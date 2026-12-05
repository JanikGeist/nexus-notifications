import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from "@nestjs/common";
import * as webPush from "web-push";
import { createSafeAgent } from "@nexusofconstructs/http/safe-fetch";
import type { UserChannelSetting, WebPushSubscription } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import {
  DELIVERY_TIMEOUT_MS,
  type ChannelHandler,
  type ChannelMessage,
  type RecipientContext,
} from "../channel.interface";
import {
  PushEndpointValidator,
  UNRESOLVED_PUSH_HOST,
} from "./push-endpoint.validator";

interface BrowserOverride {
  title?: string;
  body?: string;
  icon?: string;
  /** Page opened when the notification is clicked: a path on the web app, e.g. `/ai/approvals/<id>`. */
  url?: string;
}

/** Push services answer these for a subscription that is gone for good. */
const GONE_STATUSES = new Set([404, 410]);

/** Only paths on the app's own origin: a push must never send the user somewhere else. */
const SAME_SITE_PATH = /^\/(?!\/)[^\s\\]*$/;

@Injectable()
export class BrowserChannelHandler implements ChannelHandler {
  readonly channel = "browser";
  readonly label = "Browser push";

  private readonly logger = new Logger(BrowserChannelHandler.name);
  /**
   * Connects only to the public address it resolved and checked, so an
   * endpoint host can't rebind to an internal address after the check below.
   */
  private readonly agent = createSafeAgent("https:");

  constructor(
    private readonly pushEndpoints: PushEndpointValidator,
    private readonly prisma: PrismaService,
  ) {}

  canSend(
    setting: UserChannelSetting | null,
    subscriptions: WebPushSubscription[],
  ): boolean {
    const enabled = setting === null ? true : setting.enabled;
    return enabled && subscriptions.length > 0;
  }

  async send(
    message: ChannelMessage,
    override: Record<string, unknown> | undefined,
    _recipient: RecipientContext,
    _setting: UserChannelSetting | null,
    subscriptions: WebPushSubscription[],
  ): Promise<void> {
    const publicKey = process.env["VAPID_PUBLIC_KEY"];
    const privateKey = process.env["VAPID_PRIVATE_KEY"];
    const subject = process.env["VAPID_SUBJECT"];

    if (!publicKey || !privateKey || !subject) {
      throw new InternalServerErrorException("VAPID keys are not configured");
    }

    webPush.setVapidDetails(subject, publicKey, privateKey);

    const browserOverride = override as BrowserOverride | undefined;
    const url = browserOverride?.url;
    const payload = JSON.stringify({
      title: browserOverride?.title ?? message.title,
      body: browserOverride?.body ?? message.body,
      icon: browserOverride?.icon,
      ...(typeof url === "string" && SAME_SITE_PATH.test(url) ? { url } : {}),
    });

    // One device failing must not fail the others: the delivery counts as
    // sent once any device took it. Logs name the subscription id, never the
    // endpoint (a capability URL).
    const results = await Promise.allSettled(
      subscriptions.map((sub) => this.sendTo(sub, payload)),
    );
    const sent = results.some(
      (r) => r.status === "fulfilled" && r.value === "sent",
    );
    const failure = results.find((r) => r.status === "rejected");
    if (!sent && failure !== undefined) {
      // Errors from sendTo name the subscription id, never its endpoint.
      throw failure.reason;
    }
  }

  private async sendTo(
    sub: WebPushSubscription,
    payload: string,
  ): Promise<"sent" | "skipped"> {
    // Checked again before every send: subscriptions stored before the
    // registration check existed, or a host that now resolves elsewhere.
    const problem = await this.pushEndpoints.problem(sub.endpoint);
    if (problem === UNRESOLVED_PUSH_HOST) {
      this.logger.error(
        `Web Push failed for subscription ${sub.id}: ${problem}`,
      );
      throw new Error(problem);
    }
    if (problem) {
      this.logger.warn(
        `Web Push skipped for subscription ${sub.id}: ${problem}`,
      );
      return "skipped";
    }
    try {
      await webPush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        payload,
        { agent: this.agent, timeout: DELIVERY_TIMEOUT_MS },
      );
      return "sent";
    } catch (err) {
      const status = (err as { statusCode?: unknown }).statusCode;
      if (typeof status === "number" && GONE_STATUSES.has(status)) {
        this.logger.warn(
          `Web Push subscription ${sub.id} is gone (${status}); deleting it`,
        );
        await this.prisma.webPushSubscription
          .deleteMany({ where: { id: sub.id } })
          .catch((deleteErr: unknown) =>
            this.logger.error(
              `Could not delete subscription ${sub.id}: ${errorMessage(deleteErr)}`,
            ),
          );
      } else {
        this.logger.error(
          `Web Push failed for subscription ${sub.id}: ${
            typeof status === "number" ? `status ${status}` : errorKind(err)
          }`,
        );
      }
      throw new Error(`Web Push failed for subscription ${sub.id}`);
    }
  }
}

/**
 * A network error's code or name only: messages from the HTTP stack can name
 * the endpoint's host or URL.
 */
function errorKind(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === "string") return code;
  return err instanceof Error ? err.name : "unknown error";
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
