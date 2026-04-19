import { Injectable, Logger } from '@nestjs/common';
import type { UserChannelSetting, WebPushSubscription } from '@prisma/client';
import type { ChannelHandler, ChannelMessage, RecipientContext } from '../channel.interface';

interface DiscordConfig {
  webhookUrl?: string;
}

interface DiscordOverride {
  content?: string;
  embeds?: Record<string, unknown>[];
}

@Injectable()
export class DiscordChannelHandler implements ChannelHandler {
  readonly channel = 'discord';
  readonly label = 'Discord';
  readonly defaultRateLimitMinutes = 15;

  private readonly logger = new Logger(DiscordChannelHandler.name);

  canSend(setting: UserChannelSetting | null): boolean {
    if (!setting || !setting.enabled) return false;
    const config = setting.config as DiscordConfig | null;
    return !!config?.webhookUrl;
  }

  async send(
    message: ChannelMessage,
    override: Record<string, unknown> | undefined,
    _recipient: RecipientContext,
    setting: UserChannelSetting | null,
  ): Promise<void> {
    const config = setting?.config as DiscordConfig | null;
    const webhookUrl = config?.webhookUrl;
    if (!webhookUrl) throw new Error('No Discord webhook URL configured for user');

    const discordOverride = override as DiscordOverride | undefined;

    const body: Record<string, unknown> = {
      username: 'Nexus',
      content: discordOverride?.content ?? `**${message.title}**\n${message.body}`,
    };

    if (discordOverride?.embeds?.length) {
      body['embeds'] = discordOverride.embeds;
    }

    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text();
      this.logger.error(`Discord webhook error ${res.status}: ${text}`);
      throw new Error(`Discord delivery failed: ${res.status}`);
    }
  }
}
