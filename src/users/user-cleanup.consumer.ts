import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import {
  EVENTS_EXCHANGE,
  MessageConsumers,
  PoisonMessageError,
} from "@janikgeist/nexus-messaging";
import { PrismaService } from "../prisma/prisma.service";

/** Published by nexus-user after an admin deleted a user. */
export const USER_DELETED = "user.user.deleted";

export interface UserDeleted {
  /** The deleted user's Keycloak sub. */
  userId: string;
}

/**
 * Deletes a deleted user's notifications, channel settings and push
 * subscriptions. Notifications they sent to others stay, without a sender.
 */
@Injectable()
export class UserCleanupConsumer implements OnModuleInit {
  private readonly logger = new Logger(UserCleanupConsumer.name);

  constructor(
    private readonly consumers: MessageConsumers,
    private readonly prisma: PrismaService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.consumers.register<UserDeleted>({
      purpose: "user-cleanup",
      bindings: [{ exchange: EVENTS_EXCHANGE, routingKey: USER_DELETED }],
      validate: toUserDeleted,
      handle: async ({ data }) => {
        const removed = await this.removeUser(data.userId);
        this.logger.log(
          `user ${data.userId} deleted: removed ${removed.notifications} notification(s), ${removed.settings} setting(s), ${removed.subscriptions} push subscription(s)`,
        );
      },
    });
  }

  /** Idempotent: a second run finds nothing. Channels and deliveries cascade. */
  removeUser(userId: string): Promise<{
    notifications: number;
    settings: number;
    subscriptions: number;
  }> {
    return this.prisma.$transaction(async (tx) => {
      const notifications = await tx.notification.deleteMany({
        where: { recipientId: userId },
      });
      await tx.notification.updateMany({
        where: { senderId: userId },
        data: { senderId: null },
      });
      const settings = await tx.userChannelSetting.deleteMany({
        where: { userId },
      });
      const subscriptions = await tx.webPushSubscription.deleteMany({
        where: { userId },
      });
      return {
        notifications: notifications.count,
        settings: settings.count,
        subscriptions: subscriptions.count,
      };
    });
  }
}

export function toUserDeleted(data: unknown): UserDeleted {
  const userId = (data as { userId?: unknown } | null)?.userId;
  if (typeof userId !== "string" || userId === "") {
    throw new PoisonMessageError("user.user.deleted without a userId");
  }
  return { userId };
}
