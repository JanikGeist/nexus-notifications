import {
  HttpException,
  Inject,
  Injectable,
  OnModuleInit,
} from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import {
  AUTHZ_OPTIONS,
  type ResolvedAuthzOptions,
} from "@nexusofconstructs/authz";
import {
  COMMANDS_EXCHANGE,
  MessageConsumers,
  PoisonMessageError,
} from "@nexusofconstructs/messaging";
import { NotificationsService } from "../notifications/notifications.service";
import { SendNotificationDto } from "../notifications/dto/send-notification.dto";

/** Routing key of the command other services send notifications with. */
export const SEND_NOTIFICATION_COMMAND = "notifications.send";

/**
 * How long a failed send waits before it is tried again. A failed send is
 * mostly a dependency that is down (nexus-user, the database); retrying at
 * once would only keep the queue busy with it.
 */
export const SEND_RETRY_DELAY_MS = 30_000;

/**
 * The queued counterpart of `POST /internal/notifications`: the same payload,
 * the same validation and the same service call. The caller is the publisher's
 * broker user, checked against `ALLOWED_CALLERS` like a service token's `azp`
 * (broker user `todos` = caller `nexus-todos`).
 */
@Injectable()
export class NotificationsSendConsumer implements OnModuleInit {
  private readonly allowedCallers: Set<string>;

  constructor(
    private readonly consumers: MessageConsumers,
    private readonly notifications: NotificationsService,
    @Inject(AUTHZ_OPTIONS) authz: ResolvedAuthzOptions,
  ) {
    this.allowedCallers = new Set(authz.allowedCallers);
  }

  async onModuleInit(): Promise<void> {
    await this.consumers.register<SendNotificationDto>({
      purpose: "send",
      bindings: [
        { exchange: COMMANDS_EXCHANGE, routingKey: SEND_NOTIFICATION_COMMAND },
      ],
      retry: { delayMs: SEND_RETRY_DELAY_MS },
      validate: toSendNotificationDto,
      // Deliberately not written through the message's `tx`: the channel
      // dispatcher records deliveries on its own connection, which would wait
      // on a notification row this transaction hasn't committed. Instead the
      // send is idempotent per recipient: the notification ids derive from
      // the message id, so a redelivery skips recipients already stored.
      handle: async ({ envelope, data, caller }) => {
        if (!this.allowedCallers.has(`nexus-${caller}`)) {
          throw new PoisonMessageError(
            `caller ${caller} may not send notifications`,
          );
        }
        try {
          await this.notifications.send(data, null, {
            messageId: envelope.id,
          });
        } catch (err) {
          // A 4xx (e.g. an unknown role) fails the same way on every retry.
          if (err instanceof HttpException && err.getStatus() < 500) {
            throw new PoisonMessageError(err.message);
          }
          throw err;
        }
      },
    });
  }
}

/** Validates like the HTTP endpoint's global ValidationPipe. */
export async function toSendNotificationDto(
  data: unknown,
): Promise<SendNotificationDto> {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new PoisonMessageError("data is not an object");
  }
  const dto = plainToInstance(SendNotificationDto, data);
  const errors = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  if (errors.length > 0) {
    const problems = errors.flatMap((e) => flatten(e.property, e));
    throw new PoisonMessageError(
      `invalid notification: ${problems.join("; ")}`,
    );
  }
  return dto;
}

function flatten(
  path: string,
  error: {
    constraints?: Record<string, string>;
    children?: Array<typeof error & { property: string }>;
  },
): string[] {
  const own = Object.values(error.constraints ?? {}).map(
    (c) => `${path}: ${c}`,
  );
  const nested = (error.children ?? []).flatMap((child) =>
    flatten(`${path}.${child.property}`, child),
  );
  return [...own, ...nested];
}
