import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";

type NotificationWithChannels = Prisma.NotificationGetPayload<{
  include: { channels: true };
}>;
import { SseService } from "../stream/sse.service";
import {
  CHANNEL_HANDLERS,
  type ChannelHandler,
  type RecipientContext,
} from "./channel.interface";

@Injectable()
export class ChannelDispatcherService {
  private readonly logger = new Logger(ChannelDispatcherService.name);

  constructor(
    @Inject(CHANNEL_HANDLERS) private readonly handlers: ChannelHandler[],
    private readonly prisma: PrismaService,
    private readonly sse: SseService,
  ) {}

  async dispatch(
    notification: NotificationWithChannels,
    recipient: RecipientContext,
    ratePolicy: {
      contextKey: string | null;
      channelRateLimits: Record<string, number | null> | null;
    } = { contextKey: null, channelRateLimits: null },
    /** Per-channel fields delivered but never stored (e.g. ntfy action buttons). */
    transientOverrides?: Record<string, Record<string, unknown>>,
  ): Promise<void> {
    const channelNames = notification.channels.map((c) => c.channel);

    const [settings, subscriptions] = await Promise.all([
      this.prisma.userChannelSetting.findMany({
        where: { userId: recipient.userId, channel: { in: channelNames } },
      }),
      channelNames.includes("browser")
        ? this.prisma.webPushSubscription.findMany({
            where: { userId: recipient.userId },
          })
        : Promise.resolve([]),
    ]);

    const settingMap = new Map(settings.map((s) => [s.channel, s]));
    const payload = notification.payload as Record<
      string,
      Record<string, unknown>
    > | null;

    this.sse.emit(recipient.userId, notification);

    await Promise.allSettled(
      notification.channels.map(async (nc) => {
        const handler = this.handlers.find((h) => h.channel === nc.channel);
        if (!handler) {
          this.logger.warn(`No handler registered for channel "${nc.channel}"`);
          return;
        }

        const setting = settingMap.get(nc.channel) ?? null;
        if (!handler.canSend(setting, subscriptions)) {
          await this.prisma.notificationDelivery.create({
            data: { notificationChannelId: nc.id, status: "skipped" },
          });
          return;
        }

        if (
          await this.isRateLimited(
            recipient.userId,
            nc.channel,
            ratePolicy.contextKey,
            ratePolicy.channelRateLimits,
          )
        ) {
          this.logger.debug(
            `Rate-limited channel "${nc.channel}" for user ${recipient.userId}`,
          );
          await this.prisma.notificationDelivery.create({
            data: { notificationChannelId: nc.id, status: "skipped" },
          });
          return;
        }

        const deliveryRow = await this.prisma.notificationDelivery.create({
          data: {
            notificationChannelId: nc.id,
            status: "pending",
            attempts: 1,
          },
        });

        try {
          await handler.send(
            { title: notification.title, body: notification.body },
            transientOverrides?.[nc.channel]
              ? { ...payload?.[nc.channel], ...transientOverrides[nc.channel] }
              : payload?.[nc.channel],
            recipient,
            setting,
            subscriptions,
          );

          await this.prisma.notificationDelivery.update({
            where: { id: deliveryRow.id },
            data: { status: "sent", sentAt: new Date() },
          });
        } catch (err) {
          this.logger.error(
            `Channel "${nc.channel}" delivery failed: ${String(err)}`,
          );
          await this.prisma.notificationDelivery.update({
            where: { id: deliveryRow.id },
            data: { status: "failed", lastError: String(err) },
          });
        }
      }),
    );
  }

  private async isRateLimited(
    userId: string,
    channel: string,
    contextKey: string | null,
    channelRateLimits: Record<string, number | null> | null,
  ): Promise<boolean> {
    if (!contextKey || !channelRateLimits) return false;
    const limit = channelRateLimits[channel];
    if (limit == null || limit <= 0) return false;

    const lastDelivery = await this.prisma.notificationDelivery.findFirst({
      where: {
        status: "sent",
        notificationChannel: {
          channel,
          notification: { recipientId: userId, contextKey },
        },
      },
      orderBy: { sentAt: "desc" },
      select: { sentAt: true },
    });

    if (!lastDelivery?.sentAt) return false;
    return (Date.now() - lastDelivery.sentAt.getTime()) / 60000 < limit;
  }
}
