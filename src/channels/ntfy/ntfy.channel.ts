import { Injectable, Logger } from "@nestjs/common";
import type { UserChannelSetting } from "@prisma/client";
import {
  DELIVERY_TIMEOUT_MS,
  type ChannelHandler,
  type ChannelMessage,
  type RecipientContext,
} from "../channel.interface";

// Self-hosted ntfy server (Docker DNS name by default) + service publish token.
// See the Notion runbook "ntfy phone push: setup and user onboarding" for how the token is provisioned.
const NTFY_BASE_URL = process.env["NTFY_BASE_URL"] ?? "http://ntfy";
const NTFY_TOKEN = process.env["NTFY_TOKEN"] ?? "";

interface NtfyConfig {
  topic?: string;
}

// Rich overrides map onto ntfy's JSON publish fields.
// https://docs.ntfy.sh/publish/#publish-as-json
interface NtfyOverride {
  priority?: number; // 1 (min) .. 5 (max)
  tags?: string[]; // emoji shortcodes / labels
  click?: string; // URL opened when the notification is tapped
  actions?: unknown; // action buttons, see parseActions (never persisted)
}

/** One ntfy action button as published. https://docs.ntfy.sh/publish/#action-buttons */
export type NtfyAction =
  | { action: "view"; label: string; url: string; clear?: boolean }
  | {
      action: "http";
      label: string;
      url: string;
      method: "POST";
      headers?: { Authorization: string };
      clear?: boolean;
    };

const MAX_ACTIONS = 3;

/** https, or http on a `*.localhost` host (the dev stack). */
function isActionUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2000) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        (url.hostname === "localhost" || url.hostname.endsWith(".localhost")))
    );
  } catch {
    return false;
  }
}

/**
 * The action buttons of an override, or none at all if any of them is off:
 * at most three, `view` or `http` (POST, only an Authorization header), short
 * labels, https URLs. Their headers can carry one-time tokens, so they are
 * never logged.
 */
export function parseActions(value: unknown): NtfyAction[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_ACTIONS) return [];
  const actions: NtfyAction[] = [];
  for (const raw of value as Record<string, unknown>[]) {
    if (!raw || typeof raw !== "object") return [];
    const { action, label, url, clear } = raw;
    if (typeof label !== "string" || !label.trim() || label.length > 40)
      return [];
    if (!isActionUrl(url)) return [];
    if (clear !== undefined && typeof clear !== "boolean") return [];
    if (action === "view") {
      actions.push({
        action,
        label,
        url,
        ...(clear !== undefined ? { clear } : {}),
      });
      continue;
    }
    if (action !== "http" || raw["method"] !== "POST") return [];
    const headers = raw["headers"] as Record<string, unknown> | undefined;
    if (
      headers !== undefined &&
      (typeof headers !== "object" ||
        Object.keys(headers).some((k) => k !== "Authorization") ||
        typeof headers["Authorization"] !== "string")
    ) {
      return [];
    }
    actions.push({
      action,
      label,
      url,
      method: "POST",
      ...(headers
        ? { headers: { Authorization: headers["Authorization"] as string } }
        : {}),
      ...(clear !== undefined ? { clear } : {}),
    });
  }
  return actions;
}

@Injectable()
export class NtfyChannelHandler implements ChannelHandler {
  readonly channel = "ntfy";
  readonly label = "Phone push (ntfy)";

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
    if (!topic) throw new Error("No ntfy topic configured for user");

    const ntfyOverride = override as NtfyOverride | undefined;

    // JSON publish (POST to the server root, topic in the body). Unlike the
    // header-based API this carries UTF-8 titles/bodies safely — notification
    // text can contain umlauts/emoji that would be rejected in an HTTP header.
    const body: Record<string, unknown> = {
      topic,
      title: message.title,
      message: message.body,
    };
    if (ntfyOverride?.priority) body["priority"] = ntfyOverride.priority;
    if (ntfyOverride?.tags?.length) body["tags"] = ntfyOverride.tags;
    if (ntfyOverride?.click) body["click"] = ntfyOverride.click;
    const actions = parseActions(ntfyOverride?.actions);
    if (ntfyOverride?.actions !== undefined && actions.length === 0) {
      this.logger.warn("ntfy actions dropped: invalid");
    }
    if (actions.length > 0) body["actions"] = actions;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (NTFY_TOKEN) headers["Authorization"] = `Bearer ${NTFY_TOKEN}`;

    const res = await fetch(NTFY_BASE_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });

    if (!res.ok) {
      const text = await res.text();
      this.logger.error(`ntfy publish error ${res.status}: ${text}`);
      throw new Error(`ntfy delivery failed: ${res.status}`);
    }
  }
}
