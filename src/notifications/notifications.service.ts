import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { mapWithLimit } from "../common/map-with-limit";
import { notificationIdFor } from "./notification-id";

type PublicNotification = Omit<
  Prisma.NotificationGetPayload<object>,
  "payload"
>;
import { PrismaService } from "../prisma/prisma.service";

type NotificationWithChannels = Prisma.NotificationGetPayload<{
  include: { channels: true };
}>;
import { ChannelDispatcherService } from "../channels/channel-dispatcher.service";
import { RealtimePublisher } from "../live/realtime.publisher";
import { UserResolverService } from "../user/user-resolver.service";
import type { RecipientContext } from "../channels/channel.interface";
import type { SendNotificationDto } from "./dto/send-notification.dto";
import type { ListNotificationsDto } from "./dto/list-notifications.dto";

/** Recipients stored and dispatched at once per send. */
const RECIPIENT_CONCURRENCY = 5;

export interface SendOptions {
  /**
   * The queued message this send comes from. Makes the send idempotent per
   * recipient: a redelivery skips recipients an earlier attempt stored.
   */
  messageId?: string;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatcher: ChannelDispatcherService,
    private readonly userResolver: UserResolverService,
    private readonly live: RealtimePublisher,
  ) {}

  async send(
    dto: SendNotificationDto,
    senderId: string | null,
    options: SendOptions = {},
  ): Promise<void> {
    const recipients = await this.resolveRecipients(dto);
    if (recipients.length === 0) return;

    // ntfy action buttons can carry one-time tokens: they go to the channel
    // in memory only, never into the stored notification (inbox, SSE, DB).
    const { stored: storedOverrides, transient } = splitTransientOverrides(
      dto.channelOverrides,
    );

    const ttlDays =
      dto.ttlDays ?? parseInt(process.env["NOTIFICATION_TTL_DAYS"] ?? "30", 10);
    const expiresAt = new Date(Date.now() + ttlDays * 86_400_000);

    await mapWithLimit(recipients, RECIPIENT_CONCURRENCY, async (recipient) => {
      const id =
        options.messageId !== undefined
          ? notificationIdFor(options.messageId, recipient.userId)
          : undefined;
      let notification: NotificationWithChannels;
      try {
        notification = await this.prisma.notification.create({
          data: {
            ...(id !== undefined ? { id } : {}),
            recipientId: recipient.userId,
            senderId,
            title: dto.message.title,
            body: dto.message.body,
            payload: (storedOverrides as Prisma.InputJsonValue) ?? undefined,
            data: (dto.data as Prisma.InputJsonValue) ?? undefined,
            expiresAt,
            contextKey: dto.contextKey,
            channels: {
              create: dto.channels.map((channel) => ({ channel })),
            },
          },
          include: { channels: true },
        });
      } catch (err) {
        if (id !== undefined && isUniqueViolation(err)) {
          // Stored (and dispatched) by an earlier delivery of this message.
          this.logger.debug(
            `notification ${id} already exists; skipping its recipient`,
          );
          return;
        }
        throw err;
      }

      await this.live.created(notification);

      await this.dispatcher.dispatch(
        notification,
        recipient,
        {
          contextKey: dto.contextKey ?? null,
          channelRateLimits: dto.channelRateLimits ?? null,
        },
        transient,
      );
    });
  }

  async listForUser(
    userId: string,
    dto: ListNotificationsDto,
  ): Promise<{ notifications: PublicNotification[]; total: number }> {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const skip = (page - 1) * limit;

    const where = {
      recipientId: userId,
      deletedAt: null,
      expiresAt: { gt: new Date() },
      ...(dto.filter === "unread" ? { readAt: null } : {}),
    };

    const [notifications, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ readAt: "asc" }, { createdAt: "desc" }],
        skip,
        take: limit,
      }),
      this.prisma.notification.count({ where }),
    ]);

    return {
      notifications: notifications.map(({ payload: _p, ...n }) => n),
      total,
    };
  }

  async markRead(id: string, userId: string): Promise<PublicNotification> {
    const { payload: _p, ...n } = await this.prisma.notification.update({
      where: { id, recipientId: userId, deletedAt: null },
      data: { readAt: new Date() },
    });
    await this.live.read(userId, [id], n.readAt);
    return n;
  }

  async markUnread(id: string, userId: string): Promise<PublicNotification> {
    const { payload: _p, ...n } = await this.prisma.notification.update({
      where: { id, recipientId: userId, deletedAt: null },
      data: { readAt: null },
    });
    await this.live.read(userId, [id], null);
    return n;
  }

  async markAllRead(userId: string): Promise<void> {
    const readAt = new Date();
    await this.prisma.notification.updateMany({
      where: { recipientId: userId, readAt: null, deletedAt: null },
      data: { readAt },
    });
    await this.live.read(userId, null, readAt);
  }

  async bulkMarkRead(ids: string[], userId: string): Promise<void> {
    const readAt = new Date();
    await this.prisma.notification.updateMany({
      where: { id: { in: ids }, recipientId: userId, deletedAt: null },
      data: { readAt },
    });
    await this.live.read(userId, ids, readAt);
  }

  async bulkMarkUnread(ids: string[], userId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { id: { in: ids }, recipientId: userId, deletedAt: null },
      data: { readAt: null },
    });
    await this.live.read(userId, ids, null);
  }

  async bulkDelete(ids: string[], userId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { id: { in: ids }, recipientId: userId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    await this.live.deleted(userId, ids);
  }

  async softDelete(id: string, userId: string): Promise<void> {
    await this.prisma.notification.update({
      where: { id, recipientId: userId, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    await this.live.deleted(userId, [id]);
  }

  async countUnread(userId: string): Promise<number> {
    return this.prisma.notification.count({
      where: {
        recipientId: userId,
        readAt: null,
        deletedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
  }

  private async resolveRecipients(
    dto: SendNotificationDto,
  ): Promise<RecipientContext[]> {
    if (dto.recipientType === "user") {
      if (!dto.recipientUserId)
        throw new BadRequestException("recipientUserId is required");
      return [await this.userResolver.resolveById(dto.recipientUserId)];
    }

    if (dto.recipientType === "role") {
      if (!dto.recipientRole)
        throw new BadRequestException("recipientRole is required");
      return this.userResolver.resolveByRole(dto.recipientRole);
    }

    if (!dto.recipientUserIds?.length)
      throw new BadRequestException("recipientUserIds is required");
    return this.userResolver.resolveByIds(dto.recipientUserIds);
  }
}

function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002"
  );
}

type Overrides = Record<string, Record<string, unknown>>;

/** Splits off the override fields that must never be stored (today: ntfy `actions`). */
export function splitTransientOverrides(overrides: Overrides | undefined): {
  stored: Overrides | undefined;
  transient: Overrides | undefined;
} {
  const actions = overrides?.["ntfy"]?.["actions"];
  if (!overrides || actions === undefined)
    return { stored: overrides, transient: undefined };
  const { actions: _actions, ...ntfy } = overrides["ntfy"] ?? {};
  return { stored: { ...overrides, ntfy }, transient: { ntfy: { actions } } };
}
