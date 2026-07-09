import { Injectable, Logger } from '@nestjs/common';
import type { UserChannelSetting } from '@prisma/client';
import type { ChannelHandler, ChannelMessage, RecipientContext } from '../channel.interface';

// Self-hosted ntfy server (Docker DNS name by default) + service publish token.
// See nexus-infra/docs/runbook-ntfy.md for how the token is provisioned.
const NTFY_BASE_URL = process.env['NTFY_BASE_URL'] ?? 'http://ntfy';
const NTFY_TOKEN = process.env['NTFY_TOKEN'] ?? '';

interface NtfyConfig {
  topic?: string;
}

// Rich overrides map onto ntfy's JSON publish fields.
// https://docs.ntfy.sh/publish/#publish-as-json
interface NtfyOverride {
  priority?: number; // 1 (min) .. 5 (max)
  tags?: string[]; // emoji shortcodes / labels
  click?: string; // URL opened when the notification is tapped
}

@Injectable()
export class NtfyChannelHandler implements ChannelHandler {
  readonly channel = 'ntfy';
  readonly label = 'Phone push (ntfy)';

  private readonly logger = new Logger(NtfyChannelHandler.name);

  canSend(setting: UserChannelSetting | null): boolean {
    if (!setting || !setting.enabled) return false;
    const config = setting.config as NtfyConfig | null;
    return !!config?.topic;
  }

  async send(
    message: ChannelMessage,
    override: Record<string, unknown> | undefined,
    _recipient: RecipientContext,
    setting: UserChannelSetting | null,
  ): Promise<void> {
    const config = setting?.config as NtfyConfig | null;
    const topic = config?.topic;
    if (!topic) throw new Error('No ntfy topic configured for user');

    const ntfyOverride = override as NtfyOverride | undefined;

    // JSON publish (POST to the server root, topic in the body). Unlike the
    // header-based API this carries UTF-8 titles/bodies safely — notification
    // text can contain umlauts/emoji that would be rejected in an HTTP header.
    const body: Record<string, unknown> = {
      topic,
      title: message.title,
      message: message.body,
    };
    if (ntfyOverride?.priority) body['priority'] = ntfyOverride.priority;
    if (ntfyOverride?.tags?.length) body['tags'] = ntfyOverride.tags;
    if (ntfyOverride?.click) body['click'] = ntfyOverride.click;

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (NTFY_TOKEN) headers['Authorization'] = `Bearer ${NTFY_TOKEN}`;

    const res = await fetch(NTFY_BASE_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text();
      this.logger.error(`ntfy publish error ${res.status}: ${text}`);
      throw new Error(`ntfy delivery failed: ${res.status}`);
    }
  }
}
