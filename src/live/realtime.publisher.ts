import { Injectable, Logger } from "@nestjs/common";
import { ServiceTokenClient } from "@nexusofconstructs/authz";

/** nexus-realtime lets a user read only `notifications:<their own sub>`. */
export const NOTIFICATIONS_TOPIC_TYPE = "notifications";

/** What the bell shows of a notification: no channel overrides, no payload. */
export interface BellNotification {
  id: string;
  recipientId: string;
  senderId: string | null;
  title: string;
  body: string;
  readAt: Date | null;
  deletedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
}

/**
 * Tells a user's open tabs that their inbox changed, through nexus-realtime's
 * internal publish endpoint. Best effort and after the write: a failed publish
 * is logged and never fails the notification or the user's request; the bell
 * re-reads the inbox whenever its stream reconnects.
 */
@Injectable()
export class RealtimePublisher {
  private readonly logger = new Logger(RealtimePublisher.name);
  /** Replaceable in tests. */
  fetchFn: typeof fetch = (input, init) => fetch(input, init);

  constructor(private readonly tokens: ServiceTokenClient) {}

  created(n: BellNotification): Promise<void> {
    return this.publish(n.recipientId, "notification.created", {
      notification: {
        id: n.id,
        recipientId: n.recipientId,
        senderId: n.senderId,
        title: n.title,
        body: n.body,
        readAt: n.readAt,
        deletedAt: n.deletedAt,
        expiresAt: n.expiresAt,
        createdAt: n.createdAt,
      },
    });
  }

  /** `readAt: null` means marked unread; `ids: null` means every notification. */
  read(
    userId: string,
    ids: string[] | null,
    readAt: Date | null,
  ): Promise<void> {
    return this.publish(userId, "notification.read", { ids, readAt });
  }

  deleted(userId: string, ids: string[]): Promise<void> {
    return this.publish(userId, "notification.deleted", { ids });
  }

  private async publish(
    userId: string,
    type: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    try {
      const baseUrl =
        process.env["REALTIME_URL"] ?? "http://nexus-realtime:3000";
      const response = await this.fetchFn(
        new URL("/internal/publish", baseUrl),
        {
          method: "POST",
          headers: {
            ...(await this.tokens.authHeader("nexus-realtime")),
            "content-type": "application/json",
          },
          body: JSON.stringify({
            topic: `${NOTIFICATIONS_TOPIC_TYPE}:${userId}`,
            type,
            data,
          }),
          signal: AbortSignal.timeout(3_000),
        },
      );
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    } catch (err) {
      this.logger.warn(
        `could not publish ${type} for ${userId}: ${(err as Error).message}`,
      );
    }
  }
}
