import type { UserChannelSetting, WebPushSubscription } from '@prisma/client';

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
  readonly defaultRateLimitMinutes?: number;

  canSend(setting: UserChannelSetting | null, subscriptions: WebPushSubscription[]): boolean;

  send(
    message: ChannelMessage,
    override: Record<string, unknown> | undefined,
    recipient: RecipientContext,
    setting: UserChannelSetting | null,
    subscriptions: WebPushSubscription[],
  ): Promise<void>;
}

export const CHANNEL_HANDLERS = Symbol('CHANNEL_HANDLERS');
