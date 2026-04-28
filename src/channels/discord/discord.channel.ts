import { Injectable, Logger } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import type { UserChannelSetting } from '@prisma/client';
import type { ChannelHandler, ChannelMessage, RecipientContext } from '../channel.interface';

const FILES_URL = process.env['FILES_URL'] ?? 'http://nexus-files:3000';
const INTERNAL_JWT_SECRET = process.env['INTERNAL_JWT_SECRET'] ?? '';
const INTERNAL_JWT_ISSUER = process.env['INTERNAL_JWT_ISSUER'] ?? 'http://auth.localhost';

interface DiscordConfig {
  webhookUrl?: string;
}

interface DiscordOverride {
  content?: string;
  embeds?: Record<string, unknown>[];
  photoFileId?: string;
}

@Injectable()
export class DiscordChannelHandler implements ChannelHandler {
  readonly channel = 'discord';
  readonly label = 'Discord';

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
    const photoFileId = discordOverride?.photoFileId;

    if (photoFileId) {
      await this.sendWithAttachment(webhookUrl, message, discordOverride, photoFileId);
    } else {
      await this.sendJson(webhookUrl, message, discordOverride);
    }
  }

  private async sendJson(
    webhookUrl: string,
    message: ChannelMessage,
    override: DiscordOverride | undefined,
  ): Promise<void> {
    const body: Record<string, unknown> = {
      username: 'Nexus',
      content: override?.content ?? `**${message.title}**\n${message.body}`,
    };
    if (override?.embeds?.length) body['embeds'] = override.embeds;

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

  private async sendWithAttachment(
    webhookUrl: string,
    message: ChannelMessage,
    override: DiscordOverride | undefined,
    photoFileId: string,
  ): Promise<void> {
    const { bytes, contentType, filename } = await this.fetchFileBytes(photoFileId);

    const embeds: Record<string, unknown>[] = override?.embeds
      ? override.embeds.map((e) => ({ ...e, image: { url: `attachment://${filename}` } }))
      : [
          {
            title: message.title,
            description: message.body,
            image: { url: `attachment://${filename}` },
          },
        ];

    const payloadJson = JSON.stringify({ username: 'Nexus', embeds });

    const form = new FormData();
    form.append('payload_json', payloadJson);
    form.append('files[0]', new Blob([bytes], { type: contentType }), filename);

    const res = await fetch(webhookUrl, { method: 'POST', body: form });

    if (!res.ok) {
      const text = await res.text();
      this.logger.error(`Discord webhook error ${res.status}: ${text}`);
      throw new Error(`Discord delivery failed: ${res.status}`);
    }
  }

  private async fetchFileBytes(
    fileId: string,
  ): Promise<{ bytes: ArrayBuffer; contentType: string; filename: string }> {
    const token = jwt.sign({ caller: 'nexus-notifications' }, INTERNAL_JWT_SECRET, {
      algorithm: 'HS256',
      issuer: INTERNAL_JWT_ISSUER,
      expiresIn: 60,
    });

    const res = await fetch(`${FILES_URL}/internal/files/${fileId}/stream`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!res.ok) throw new Error(`Failed to fetch file ${fileId}: ${res.status}`);

    const contentType = res.headers.get('content-type') ?? 'application/octet-stream';
    const disposition = res.headers.get('content-disposition') ?? '';
    const filenameMatch = disposition.match(/filename="([^"]+)"/);
    const filename = filenameMatch?.[1] ? decodeURIComponent(filenameMatch[1]) : 'photo';

    const bytes = await res.arrayBuffer();
    return { bytes, contentType, filename };
  }
}
