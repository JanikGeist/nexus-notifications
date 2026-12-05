import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { OIDC_CONFIG } from "@nexusofconstructs/authz";
import { createTestOidc } from "@nexusofconstructs/authz/testing";
import { AmqpConnection } from "@nexusofconstructs/messaging";
import {
  createTestBroker,
  createTestDatabase,
  type TestBroker,
} from "@nexusofconstructs/testing";
import { AppModule } from "../../src/app.module";
import { configureApp } from "../../src/app.setup";
import { PushEndpointValidator } from "../../src/channels/browser/push-endpoint.validator";
import {
  CHANNEL_HANDLERS,
  type ChannelHandler,
  type RecipientContext,
} from "../../src/channels/channel.interface";
import { PrismaService } from "../../src/prisma/prisma.service";
import { UserResolverService } from "../../src/user/user-resolver.service";

export const ALICE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const BOB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
/** Holds ROLE_ADMIN; the only member of that role. */
export const ADMIN = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

/** Services that may send notifications in these tests. */
export const ALLOWED_CALLERS = "nexus-todos,nexus-mcp";

export interface Delivery {
  channel: string;
  userId: string;
  title: string;
}

export interface IntegrationApp {
  app: INestApplication;
  prisma: PrismaService;
  broker: TestBroker;
  /** What the channels (email, Discord, Web Push, ntfy) were asked to send. */
  deliveries: Delivery[];
  /** Signed identity headers of a browser session, verified for real. */
  as(userId: string): Record<string, string>;
  /** Another service's Keycloak token for this service. */
  service(caller: string): Promise<Record<string, string>>;
  close(): Promise<void>;
}

const recipient = (userId: string): RecipientContext => ({
  userId,
  email: `${userId.slice(0, 5)}@example.com`,
  username: userId.slice(0, 5),
});

/**
 * The real app on its own migrated MySQL database and broker vhost. Stand-ins:
 * the OIDC issuer (a local test issuer the guards verify against), nexus-user's
 * recipient lookup, the delivery channels (they would reach mail servers,
 * Discord, push services and ntfy; here they record what they were asked to
 * send) and the DNS check of push endpoints.
 */
export async function startApp(): Promise<IntegrationApp> {
  process.env["DATABASE_URL"] = await createTestDatabase();
  const broker = await createTestBroker();
  process.env["AMQP_URL"] = await broker.urlFor("notifications");
  process.env["ALLOWED_CALLERS"] = ALLOWED_CALLERS;
  process.env["UNSUBSCRIBE_SECRET"] = "integration-test-secret";

  const oidc = await createTestOidc();
  const headers = new Map<string, Record<string, string>>();
  for (const userId of [ALICE, BOB, ADMIN]) {
    headers.set(
      userId,
      await oidc.headers({
        ...recipient(userId),
        roles: userId === ADMIN ? ["ROLE_USER", "ROLE_ADMIN"] : ["ROLE_USER"],
      }),
    );
  }

  const deliveries: Delivery[] = [];
  const handlers: ChannelHandler[] = [
    "email",
    "discord",
    "browser",
    "ntfy",
  ].map((channel) => ({
    channel,
    label: channel,
    canSend: () => true,
    send: (message, _override, to) => {
      deliveries.push({ channel, userId: to.userId, title: message.title });
      return Promise.resolve();
    },
  }));
  const resolver: Pick<
    UserResolverService,
    "resolveById" | "resolveByRole" | "resolveByIds"
  > = {
    resolveById: (userId) => Promise.resolve(recipient(userId)),
    resolveByRole: (role) =>
      Promise.resolve(role === "ROLE_ADMIN" ? [recipient(ADMIN)] : []),
    resolveByIds: (userIds) => Promise.resolve(userIds.map(recipient)),
  };

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(OIDC_CONFIG)
    .useValue(oidc.config)
    .overrideProvider(CHANNEL_HANDLERS)
    .useValue(handlers)
    .overrideProvider(UserResolverService)
    .useValue(resolver)
    .overrideProvider(PushEndpointValidator)
    .useValue({ problem: () => Promise.resolve(null) })
    .compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  // Consumers declare their queues once the broker connection is up. Waiting
  // here keeps a short test file from closing the app mid-setup, which
  // amqp-connection-manager reports as an unhandled "Channel ended" error.
  const amqp = app.get(AmqpConnection);
  await Promise.all([
    amqp.consumeChannel.waitForConnect(),
    amqp.publishChannel.waitForConnect(),
  ]);

  return {
    app,
    prisma: app.get(PrismaService),
    broker,
    deliveries,
    as(userId) {
      const set = headers.get(userId);
      if (!set) throw new Error(`no identity for ${userId}`);
      return set;
    },
    async service(caller) {
      const token = await oidc.serviceToken(caller, "nexus-notifications");
      return { Authorization: `Bearer ${token}` };
    },
    async close() {
      await app.close();
      await broker.close();
    },
  };
}

/** Polls `check` until it stops throwing (consumers attach asynchronously). */
export async function eventually<T>(
  check: () => Promise<T>,
  timeoutMs = 10_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}
