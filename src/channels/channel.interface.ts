import type { UserChannelSetting, WebPushSubscription } from "@prisma/client";

export interface RecipientContext {
  userId: string;
  email: string;
  username: string;
}

export interface ChannelMessage {
  title: string;
  body: string;
}

export interface ChannelHandler {
  readonly channel: string;
  readonly label: string;

  canSend(
    setting: UserChannelSetting | null,
    subscriptions: WebPushSubscription[],
  ): boolean;

  send(
    message: ChannelMessage,
    override: Record<string, unknown> | undefined,
    recipient: RecipientContext,
    setting: UserChannelSetting | null,
    subscriptions: WebPushSubscription[],
  ): Promise<void>;
}

export const CHANNEL_HANDLERS = Symbol("CHANNEL_HANDLERS");

/**
 * The most one outbound call of a channel may take. A channel that never
 * answers must not hold a queued message (and so the consumer) for longer.
 */
export const DELIVERY_TIMEOUT_MS = 10_000;
