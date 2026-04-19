import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import * as Handlebars from 'handlebars';
import type { UserChannelSetting, WebPushSubscription } from '@prisma/client';
import type { ChannelHandler, ChannelMessage, RecipientContext } from '../channel.interface';

interface EmailOverride {
  subject?: string;
  htmlBody?: string;
}

@Injectable()
export class EmailChannelHandler implements ChannelHandler {
  readonly channel = 'email';
  readonly label = 'Email';
  readonly defaultRateLimitMinutes = 1440;

  private readonly logger = new Logger(EmailChannelHandler.name);
  private readonly template: HandlebarsTemplateDelegate;

  constructor() {
    const tplPath = path.join(__dirname, 'templates', 'notification.hbs');
    const source = fs.readFileSync(tplPath, 'utf8');
    this.template = Handlebars.compile(source);
  }

  canSend(setting: UserChannelSetting | null): boolean {
    return setting === null ? true : setting.enabled;
  }

  async send(
    message: ChannelMessage,
    override: Record<string, unknown> | undefined,
    recipient: RecipientContext,
  ): Promise<void> {
    const emailOverride = override as EmailOverride | undefined;
    const subject = emailOverride?.subject ?? message.title;
    const htmlBody =
      emailOverride?.htmlBody ??
      this.template({ title: message.title, body: message.body, username: recipient.username });

    const apiKey = process.env['MAILGUN_API_KEY'];
    const domain = process.env['MAILGUN_DOMAIN'];
    const from = process.env['MAILGUN_FROM'] ?? `Nexus <noreply@${domain}>`;

    if (!apiKey || !domain) {
      throw new InternalServerErrorException('Mailgun is not configured');
    }

    const formData = new URLSearchParams({
      from,
      to: recipient.email,
      subject,
      html: htmlBody,
      text: message.body,
    });

    const res = await fetch(`https://api.mailgun.net/v3/${domain}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`api:${apiKey}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: formData.toString(),
    });

    if (!res.ok) {
      const text = await res.text();
      this.logger.error(`Mailgun error ${res.status}: ${text}`);
      throw new Error(`Mailgun delivery failed: ${res.status}`);
    }
  }
}
