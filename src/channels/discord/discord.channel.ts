import { Injectable, Logger } from "@nestjs/common";
import { ServiceTokenClient } from "@nexusofconstructs/authz";
import { safeFetch } from "@nexusofconstructs/http/safe-fetch";
import type { UserChannelSetting } from "@prisma/client";
import {
  DELIVERY_TIMEOUT_MS,
  type ChannelHandler,
  type ChannelMessage,
  type RecipientContext,
} from "../channel.interface";

const FILES_URL = process.env["FILES_URL"] ?? "http://nexus-files:3000";
/** Discord answers a webhook with a short JSON body; anything longer is only logged. */
const WEBHOOK_RESPONSE_MAX_BYTES = 64 * 1024;
/** Discord's API asks every client to identify itself; the safe fetch sends no default. */
const USER_AGENT = "nexus-notifications (+https://nexusofconstructs.de)";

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
  readonly channel = "discord";
  readonly label = "Discord";

  private readonly logger = new Logger(DiscordChannelHandler.name);

  constructor(private readonly tokens: ServiceTokenClient) {}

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
    if (!webhookUrl)
      throw new Error("No Discord webhook URL configured for user");

    const discordOverride = override as DiscordOverride | undefined;
    const photoFileId = discordOverride?.photoFileId;

    if (photoFileId) {
      await this.sendWithAttachment(
        webhookUrl,
        message,
        discordOverride,
        photoFileId,
      );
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
      username: "Nexus",
      content: override?.content ?? `**${message.title}**\n${message.body}`,
    };
    if (override?.embeds?.length) body["embeds"] = override.embeds;

    await this.post(webhookUrl, "application/json", JSON.stringify(body));
  }

  private async sendWithAttachment(
    webhookUrl: string,
    message: ChannelMessage,
    override: DiscordOverride | undefined,
    photoFileId: string,
  ): Promise<void> {
    const { bytes, contentType, filename } =
      await this.fetchFileBytes(photoFileId);

    const embeds: Record<string, unknown>[] = override?.embeds
      ? override.embeds.map((e) => ({
          ...e,
          image: { url: `attachment://${filename}` },
        }))
      : [
          {
            title: message.title,
            description: message.body,
            image: { url: `attachment://${filename}` },
          },
        ];

    const payloadJson = JSON.stringify({ username: "Nexus", embeds });

    const form = new FormData();
    form.append("payload_json", payloadJson);
    form.append("files[0]", new Blob([bytes], { type: contentType }), filename);

    // Serialised through a Response to get the multipart bytes and boundary.
    const encoded = new Response(form);
    await this.post(
      webhookUrl,
      encoded.headers.get("content-type") ?? "multipart/form-data",
      new Uint8Array(await encoded.arrayBuffer()),
    );
  }

  /**
   * The webhook URL is user-supplied: sent through the SSRF-safe fetch, which
   * only dials a public address (pinned against DNS rebinding) and never
   * follows a redirect for a POST.
   */
  private async post(
    webhookUrl: string,
    contentType: string,
    body: string | Uint8Array,
  ): Promise<void> {
    const res = await safeFetch(webhookUrl, {
      method: "POST",
      headers: { "content-type": contentType, "user-agent": USER_AGENT },
      body,
      httpsOnly: true,
      maxBytes: WEBHOOK_RESPONSE_MAX_BYTES,
      onOversize: "truncate",
      timeoutMs: DELIVERY_TIMEOUT_MS,
    });

    if (!res.ok) {
      this.logger.error(
        `Discord webhook error ${res.status}: ${res.body.toString("utf8")}`,
      );
      throw new Error(`Discord delivery failed: ${res.status}`);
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
      : "photo";

    const bytes = await res.arrayBuffer();
    return { bytes, contentType, filename };
  }
}
