import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from "@nestjs/common";
import * as webPush from "web-push";
import { createSafeAgent } from "@janikgeist/nexus-http/safe-fetch";
import type { UserChannelSetting, WebPushSubscription } from "@prisma/client";
import type {
  ChannelHandler,
  ChannelMessage,
  RecipientContext,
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

  constructor(private readonly pushEndpoints: PushEndpointValidator) {}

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

    await Promise.all(
      subscriptions.map(async (sub) => {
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
          return;
        }
        try {
          await webPush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            payload,
            { agent: this.agent },
          );
        } catch (err) {
          this.logger.error(
            `Web Push failed for endpoint ${sub.endpoint}: ${String(err)}`,
          );
          throw err;
        }
      }),
    );
  }
}
