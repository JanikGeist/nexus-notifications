import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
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

  private readonly logger = new Logger(EmailChannelHandler.name);
  private readonly template: HandlebarsTemplateDelegate;

  constructor() {
    const tplPath = path.join(__dirname, 'templates', 'notification.hbs');
    const source = fs.readFileSync(tplPath, 'utf8');
    this.template = Handlebars.compile(source);
  }

  static buildToken(userId: string): string {
    const secret = process.env['UNSUBSCRIBE_SECRET'];
    if (!secret) throw new Error('UNSUBSCRIBE_SECRET is not configured');
    return crypto.createHmac('sha256', secret).update(userId).digest('hex');
  }

  private buildUnsubscribeUrl(userId: string): string {
    const base = process.env['PUBLIC_BASE_URL'] ?? 'https://nexusofconstructs.de';
    const token = EmailChannelHandler.buildToken(userId);
    return `${base}/api/notifications/unsubscribe/email?userId=${encodeURIComponent(userId)}&token=${token}`;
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
    const unsubscribeUrl = this.buildUnsubscribeUrl(recipient.userId);
    const safe = (s: string): Handlebars.SafeString =>
      new Handlebars.SafeString(Handlebars.escapeExpression(s));
    const htmlBody =
      emailOverride?.htmlBody ??
      this.template({
        title: safe(message.title),
        body: safe(message.body),
        username: safe(recipient.username),
        unsubscribeUrl: safe(unsubscribeUrl),
      });

    const apiKey = process.env['MAILGUN_API_KEY'];
    const domain = process.env['MAILGUN_DOMAIN'];
    const from = process.env['MAILGUN_FROM'] ?? `Nexus <noreply@${domain}>`;
    const region = process.env['MAILGUN_REGION'] ?? 'us';

    if (!apiKey || !domain) {
      throw new InternalServerErrorException('Mailgun is not configured');
    }

    const apiBase = region === 'eu' ? 'api.eu.mailgun.net' : 'api.mailgun.net';

    const formData = new URLSearchParams({
      from,
      to: recipient.email,
      subject,
      html: htmlBody,
      text: message.body,
    });

    const res = await fetch(`https://${apiBase}/v3/${domain}/messages`, {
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
