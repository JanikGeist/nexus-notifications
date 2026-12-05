import { randomUUID } from "node:crypto";
import { request as httpRequest, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import request = require("supertest");
import { openApiOperations } from "@nexusofconstructs/testing";
import { ADMIN, ALICE, BOB, startApp, type IntegrationApp } from "./harness";

/**
 * Bob against Alice's notification, channel settings and push subscription on
 * a real database, rebuilt before every case. Every call must leave her rows
 * as they were, and no response may reveal her notification. Every route of
 * the API is listed in FOREIGN, OWN or STREAM: a new one without an entry
 * fails "covers every route".
 */
interface Alice {
  notification: string;
  title: string;
  endpoint: string;
}

type Method = "get" | "post" | "put" | "patch" | "delete";
type Auth = (it: IntegrationApp) => Promise<Record<string, string>>;

const asUser =
  (userId: string): Auth =>
  (it) =>
    Promise.resolve(it.as(userId));

interface Case {
  operation: string;
  auth?: Auth;
  call: (a: Alice) => { path: string; body?: object };
  /** Two values where either is correct, as long as nothing changes. */
  status: number | number[];
}

const FOREIGN: Case[] = [
  {
    operation: "PATCH /{id}/read",
    call: (a) => ({ path: `/${a.notification}/read` }),
    status: 404,
  },
  {
    operation: "PATCH /{id}/unread",
    call: (a) => ({ path: `/${a.notification}/unread` }),
    status: 404,
  },
  {
    operation: "DELETE /{id}",
    call: (a) => ({ path: `/${a.notification}` }),
    status: 404,
  },
  // The bulk routes skip ids that aren't the caller's.
  {
    operation: "POST /bulk-read",
    call: (a) => ({ path: "/bulk-read", body: { ids: [a.notification] } }),
    status: [204, 404],
  },
  {
    operation: "POST /bulk-unread",
    call: (a) => ({ path: "/bulk-unread", body: { ids: [a.notification] } }),
    status: [204, 404],
  },
  {
    operation: "POST /bulk-delete",
    call: (a) => ({ path: "/bulk-delete", body: { ids: [a.notification] } }),
    status: [204, 404],
  },
  {
    operation: "DELETE /push-subscription",
    call: (a) => ({
      path: "/push-subscription",
      body: { endpoint: a.endpoint },
    }),
    status: [204, 404],
  },
  {
    operation: "GET /unsubscribe/email",
    call: () => ({
      path: `/unsubscribe/email?userId=${ALICE}&token=${"0".repeat(64)}`,
    }),
    status: 403,
  },
  {
    operation: "POST /admin/notifications",
    call: () => ({
      path: "/admin/notifications",
      body: {
        recipientType: "user",
        recipientUserId: ALICE,
        channels: ["email"],
        message: { title: "from bob", body: "x" },
      },
    }),
    status: 403,
  },
  {
    operation: "POST /internal/notifications",
    call: () => ({
      path: "/internal/notifications",
      body: {
        recipientType: "user",
        recipientUserId: ALICE,
        channels: ["email"],
        message: { title: "from bob", body: "x" },
      },
    }),
    status: 401,
  },
  {
    operation: "POST /internal/notifications",
    auth: (it) => it.service("nexus-meals"),
    call: () => ({
      path: "/internal/notifications",
      body: {
        recipientType: "user",
        recipientUserId: ALICE,
        channels: ["email"],
        message: { title: "from meals", body: "x" },
      },
    }),
    status: [401, 403],
  },
];

/** Bob's own data: allowed, but never Alice's. */
const OWN: Array<{
  operation: string;
  call: () => { path: string; body?: object };
}> = [
  { operation: "GET /health", call: () => ({ path: "/health" }) },
  { operation: "GET /", call: () => ({ path: "/?filter=all" }) },
  { operation: "POST /read-all", call: () => ({ path: "/read-all" }) },
  { operation: "GET /settings", call: () => ({ path: "/settings" }) },
  {
    operation: "PUT /settings/{channel}",
    call: () => ({ path: "/settings/email", body: { enabled: false } }),
  },
  {
    operation: "POST /push-subscription",
    call: () => ({
      path: "/push-subscription",
      body: {
        endpoint: `https://push.example.com/bob-${randomUUID()}`,
        p256dh: "key",
        auth: "auth",
      },
    }),
  },
  {
    operation: "GET /vapid-public-key",
    call: () => ({ path: "/vapid-public-key" }),
  },
  { operation: "GET /channels", call: () => ({ path: "/channels" }) },
];

/** Long-lived: covered by the stream test below, not the matrix. */
const STREAM = ["GET /stream"];

/**
 * Rows in a stable order, nested includes too: MySQL returns rows without an
 * ORDER BY in no particular order, so a before/after comparison must not
 * depend on it.
 */
function stable(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .map(stable)
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  if (value === null || typeof value !== "object" || value instanceof Date) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [key, stable(inner)]),
  );
}

describe("owner scoping (real MySQL)", () => {
  let it_: IntegrationApp;
  let alice: Alice;

  async function send(
    auth: Auth,
    method: Method,
    { path, body }: { path: string; body?: object },
  ) {
    const req = request(it_.app.getHttpServer())
      [method](path)
      .set(await auth(it_));
    return body ? req.send(body) : req;
  }

  /** Everything Alice has here, as stored. */
  const aliceRows = async () =>
    stable(
      await Promise.all([
        it_.prisma.notification.findMany({
          where: { recipientId: ALICE },
          include: { channels: true },
        }),
        it_.prisma.userChannelSetting.findMany({ where: { userId: ALICE } }),
        it_.prisma.webPushSubscription.findMany({ where: { userId: ALICE } }),
      ]),
    );

  async function notifyAlice(title: string): Promise<void> {
    await send((it) => it.service("nexus-todos"), "post", {
      path: "/internal/notifications",
      body: {
        recipientType: "user",
        recipientUserId: ALICE,
        channels: ["email", "browser"],
        message: { title, body: "secret" },
      },
    }).then((r) => expect(r.status).toBeLessThan(300));
  }

  beforeAll(async () => {
    it_ = await startApp();
  });

  afterAll(async () => {
    await it_.close();
  }, 30_000);

  beforeEach(async () => {
    await it_.prisma.$transaction([
      it_.prisma.notification.deleteMany({ where: { recipientId: ALICE } }),
      it_.prisma.userChannelSetting.deleteMany({ where: { userId: ALICE } }),
      it_.prisma.webPushSubscription.deleteMany({ where: { userId: ALICE } }),
    ]);
    const title = `alice ${randomUUID()}`;
    const endpoint = `https://push.example.com/alice-${randomUUID()}`;
    await notifyAlice(title);
    await send(asUser(ALICE), "put", {
      path: "/settings/email",
      body: { enabled: true },
    }).then((r) => expect(r.status).toBe(200));
    await send(asUser(ALICE), "post", {
      path: "/push-subscription",
      body: { endpoint, p256dh: "key", auth: "auth" },
    }).then((r) => expect(r.status).toBeLessThan(300));
    const row = await it_.prisma.notification.findFirstOrThrow({
      where: { recipientId: ALICE, title },
    });
    alice = { notification: row.id, title, endpoint };
  });

  function expectNoLeak(text: string, sent: string): void {
    for (const value of Object.values(alice)) {
      if (!sent.includes(value)) expect(text).not.toContain(value);
    }
  }

  it("covers every route of the API", () => {
    const document = SwaggerModule.createDocument(
      it_.app,
      new DocumentBuilder().build(),
    );
    const listed = new Set([
      ...FOREIGN.map((c) => c.operation),
      ...OWN.map((c) => c.operation),
      ...STREAM,
    ]);
    expect(openApiOperations(document)).toEqual([...listed].sort());
  });

  it.each(FOREIGN)(
    "$operation against Alice's data: $status, her rows unchanged",
    async ({ operation, auth = asUser(BOB), call, status }) => {
      const before = await aliceRows();
      const sent = call(alice);
      const method = operation.split(" ")[0]!.toLowerCase() as Method;
      const res = await send(auth, method, sent);
      expect([status].flat()).toContain(res.status);
      expectNoLeak(res.text, sent.path + JSON.stringify(sent.body ?? {}));
      expect(await aliceRows()).toEqual(before);
    },
  );

  it.each(OWN)(
    "$operation for Bob never reaches or reveals Alice's data",
    async ({ operation, call }) => {
      const before = await aliceRows();
      const method = operation.split(" ")[0]!.toLowerCase() as Method;
      const res = await send(asUser(BOB), method, call());
      expect(res.status).toBeLessThan(400);
      expectNoLeak(res.text, "");
      expect(await aliceRows()).toEqual(before);
    },
  );

  it("sends Alice's notification on her channels and nobody else's", async () => {
    const title = `alice ${randomUUID()}`;
    await notifyAlice(title);
    const sent = it_.deliveries.filter((d) => d.title === title);
    expect(sent.map((d) => d.channel).sort()).toEqual(["browser", "email"]);
    expect(sent.every((d) => d.userId === ALICE)).toBe(true);
  });

  it("delivers a role notification to the role's members only", async () => {
    const title = `admins ${randomUUID()}`;
    await send((it) => it.service("nexus-todos"), "post", {
      path: "/internal/notifications",
      body: {
        recipientType: "role",
        recipientRole: "ROLE_ADMIN",
        channels: ["email"],
        message: { title, body: "x" },
      },
    }).then((r) => expect(r.status).toBeLessThan(300));
    const rows = await it_.prisma.notification.findMany({ where: { title } });
    expect(rows.map((n) => n.recipientId)).toEqual([ADMIN]);
  });

  it("streams Alice's notification to her stream only", async () => {
    await it_.app.listen(0, "127.0.0.1");
    const { port } = it_.app.getHttpServer().address() as AddressInfo;
    const open = (userId: string) =>
      new Promise<{ res: IncomingMessage; data: string[] }>(
        (resolve, reject) => {
          const req = httpRequest(
            {
              port,
              host: "127.0.0.1",
              path: "/stream",
              headers: it_.as(userId),
            },
            (res) => {
              const data: string[] = [];
              res.on("data", (chunk: Buffer) => data.push(chunk.toString()));
              resolve({ res, data });
            },
          );
          req.on("error", reject);
          req.end();
        },
      );
    const [aliceStream, bobStream] = await Promise.all([
      open(ALICE),
      open(BOB),
    ]);
    try {
      expect(aliceStream.res.statusCode).toBe(200);
      expect(bobStream.res.statusCode).toBe(200);
      const title = `alice ${randomUUID()}`;
      await notifyAlice(title);
      const deadline = Date.now() + 5_000;
      while (
        !aliceStream.data.join("").includes(title) &&
        Date.now() < deadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(aliceStream.data.join("")).toContain(title);
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(bobStream.data.join("")).not.toContain(title);
    } finally {
      aliceStream.res.destroy();
      bobStream.res.destroy();
    }
  });

  it("still serves Alice her own notification (the matrix refused Bob, not everyone)", async () => {
    await send(asUser(ALICE), "patch", {
      path: `/${alice.notification}/read`,
    }).then((r) => expect(r.status).toBeLessThan(300));
    const list = await send(asUser(ALICE), "get", { path: "/?filter=all" });
    expect(list.text).toContain(alice.title);
  });
});
