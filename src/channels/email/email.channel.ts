import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from "@nestjs/common";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { ServiceTokenClient } from "@nexusofconstructs/authz";
import * as Handlebars from "handlebars";
import type { UserChannelSetting } from "@prisma/client";
import {
  DELIVERY_TIMEOUT_MS,
  type ChannelHandler,
  type ChannelMessage,
  type RecipientContext,
} from "../channel.interface";

const FILES_URL = process.env["FILES_URL"] ?? "http://nexus-files:3000";

const INLINE_CID = "plant-photo";

interface EmailOverride {
  subject?: string;
  htmlBody?: string;
  photoFileId?: string;
}

@Injectable()
export class EmailChannelHandler implements ChannelHandler {
  readonly channel = "email";
  readonly label = "Email";

  private readonly logger = new Logger(EmailChannelHandler.name);
  private readonly template: HandlebarsTemplateDelegate;

  constructor(private readonly tokens: ServiceTokenClient) {
    const tplPath = path.join(__dirname, "templates", "notification.hbs");
    const source = fs.readFileSync(tplPath, "utf8");
    this.template = Handlebars.compile(source);
  }

  static buildToken(userId: string): string {
    const secret = process.env["UNSUBSCRIBE_SECRET"];
    if (!secret) throw new Error("UNSUBSCRIBE_SECRET is not configured");
    return crypto.createHmac("sha256", secret).update(userId).digest("hex");
  }

  private buildUnsubscribeUrl(userId: string): string {
    const base =
      process.env["PUBLIC_BASE_URL"] ?? "https://nexusofconstructs.de";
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

    const apiKey = process.env["MAILGUN_API_KEY"];
    const domain = process.env["MAILGUN_DOMAIN"];
    const from = process.env["MAILGUN_FROM"] ?? `Nexus <noreply@${domain}>`;
    const region = process.env["MAILGUN_REGION"] ?? "us";

    if (!apiKey || !domain) {
      throw new InternalServerErrorException("Mailgun is not configured");
    }

    const apiBase = region === "eu" ? "api.eu.mailgun.net" : "api.mailgun.net";
    const apiUrl = `https://${apiBase}/v3/${domain}/messages`;
    const auth = `Basic ${Buffer.from(`api:${apiKey}`).toString("base64")}`;

    if (emailOverride?.photoFileId) {
      await this.sendWithInlinePhoto(
        apiUrl,
        auth,
        from,
        recipient.email,
        subject,
        htmlBody,
        message.body,
        emailOverride.photoFileId,
      );
    } else {
      await this.sendPlain(
        apiUrl,
        auth,
        from,
        recipient.email,
        subject,
        htmlBody,
        message.body,
      );
    }
  }

  private async sendPlain(
    apiUrl: string,
    auth: string,
    from: string,
    to: string,
    subject: string,
    html: string,
    text: string,
  ): Promise<void> {
    const body = new URLSearchParams({ from, to, subject, html, text });
    const res = await fetch(apiUrl, {
      method: "POST",
      headers: {
        Authorization: auth,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });
    if (!res.ok) {
      const err = await res.text();
      this.logger.error(`Mailgun error ${res.status}: ${err}`);
      throw new Error(`Mailgun delivery failed: ${res.status}`);
    }
  }

  private async sendWithInlinePhoto(
    apiUrl: string,
    auth: string,
    from: string,
    to: string,
    subject: string,
    html: string,
    text: string,
    photoFileId: string,
  ): Promise<void> {
    const { bytes, contentType } = await this.fetchFileBytes(photoFileId);

    const form = new FormData();
    form.append("from", from);
    form.append("to", to);
    form.append("subject", subject);
    form.append("html", html);
    form.append("text", text);
    form.append("inline", new Blob([bytes], { type: contentType }), INLINE_CID);

    const res = await fetch(apiUrl, {
      method: "POST",
      headers: { Authorization: auth },
      body: form,
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });
    if (!res.ok) {
      const err = await res.text();
      this.logger.error(`Mailgun error ${res.status}: ${err}`);
      throw new Error(`Mailgun delivery failed: ${res.status}`);
    }
  }

  private async fetchFileBytes(
    fileId: string,
  ): Promise<{ bytes: ArrayBuffer; contentType: string; filename: string }> {
    const { authorization } = await this.tokens.authHeader("nexus-files");

    const res = await fetch(`${FILES_URL}/internal/files/${fileId}/stream`, {
      headers: { authorization },
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });

    if (!res.ok)
      throw new Error(`Failed to fetch file ${fileId}: ${res.status}`);

    const contentType =
      res.headers.get("content-type") ?? "application/octet-stream";
    const disposition = res.headers.get("content-disposition") ?? "";
    const filenameMatch = disposition.match(/filename="([^"]+)"/);
    const filename = filenameMatch?.[1]
      ? decodeURIComponent(filenameMatch[1])
      : INLINE_CID;

    const bytes = await res.arrayBuffer();
    return { bytes, contentType, filename };
  }
}
