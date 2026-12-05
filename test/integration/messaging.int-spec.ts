import { randomUUID } from "node:crypto";
import request = require("supertest");
import {
  COMMANDS_EXCHANGE,
  createEnvelope,
  EVENTS_EXCHANGE,
} from "@nexusofconstructs/messaging";
import { SEND_NOTIFICATION_COMMAND } from "../../src/internal/notifications-send.consumer";
import { notificationIdFor } from "../../src/notifications/notification-id";
import { USER_DELETED } from "../../src/users/user-cleanup.consumer";
import {
  ADMIN,
  ALICE,
  BOB,
  eventually,
  startApp,
  type IntegrationApp,
} from "./harness";

describe("messaging (real RabbitMQ)", () => {
  let it_: IntegrationApp;
  const http = () => request(it_.app.getHttpServer());

  const command = (recipientUserId: string, title: string) =>
    createEnvelope(
      SEND_NOTIFICATION_COMMAND,
      {
        recipientType: "user",
        recipientUserId,
        channels: ["ntfy"],
        message: { title, body: "x" },
      },
      "nexus-todos",
    );

  /** Row counts of everything a user has here. */
  const owned = (userId: string) =>
    Promise.all([
      it_.prisma.notification.count({ where: { recipientId: userId } }),
      it_.prisma.userChannelSetting.count({ where: { userId } }),
      it_.prisma.webPushSubscription.count({ where: { userId } }),
    ]);

  beforeAll(async () => {
    it_ = await startApp();
    // The consumers declare their queues once the broker connection is up.
    await eventually(() => it_.broker.messageCount("notifications.send"));
    await eventually(() =>
      it_.broker.messageCount("notifications.user-cleanup"),
    );
  });

  afterAll(async () => {
    await it_.close();
  }, 30_000);

  it("stores and delivers a notifications.send command from an allowed service", async () => {
    const title = `reminder ${randomUUID()}`;
    await it_.broker.publishAs(
      "todos",
      COMMANDS_EXCHANGE,
      SEND_NOTIFICATION_COMMAND,
      command(ALICE, title),
    );
    await eventually(async () => {
      expect(
        await it_.prisma.notification.count({
          where: { recipientId: ALICE, title },
        }),
      ).toBe(1);
    });
    await eventually(async () => {
      expect(it_.deliveries.filter((d) => d.title === title)).toEqual([
        { channel: "ntfy", userId: ALICE, title },
      ]);
    });
  });

  it("skips a recipient an earlier delivery of the same message stored", async () => {
    const title = `fan-out ${randomUUID()}`;
    const env = createEnvelope(
      SEND_NOTIFICATION_COMMAND,
      {
        recipientType: "users",
        recipientUserIds: [ALICE, BOB],
        channels: ["ntfy"],
        message: { title, body: "x" },
      },
      "nexus-todos",
    );
    // What an earlier, half-finished delivery of this message left behind.
    await it_.prisma.notification.create({
      data: {
        id: notificationIdFor(env.id, ALICE),
        recipientId: ALICE,
        title,
        body: "x",
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });

    await it_.broker.publishAs(
      "todos",
      COMMANDS_EXCHANGE,
      SEND_NOTIFICATION_COMMAND,
      env,
    );

    await eventually(async () => {
      expect(
        it_.deliveries.filter((d) => d.title === title).map((d) => d.userId),
      ).toEqual([BOB]);
    });
    expect(await it_.prisma.notification.count({ where: { title } })).toBe(2);
    expect(await it_.broker.messageCount("notifications.send.retry")).toBe(0);
  });

  it("parks a command from a service outside ALLOWED_CALLERS, and sends nothing", async () => {
    const title = `forged ${randomUUID()}`;
    await it_.broker.publishAs(
      "meals",
      COMMANDS_EXCHANGE,
      SEND_NOTIFICATION_COMMAND,
      command(ALICE, title),
    );
    await eventually(async () => {
      expect(await it_.broker.messageCount("notifications.send.dlq")).toBe(1);
    });
    expect(await it_.prisma.notification.count({ where: { title } })).toBe(0);
    expect(it_.deliveries.filter((d) => d.title === title)).toEqual([]);
  });

  it("parks an invalid command", async () => {
    const before = await it_.broker.messageCount("notifications.send.dlq");
    await it_.broker.publishAs(
      "todos",
      COMMANDS_EXCHANGE,
      SEND_NOTIFICATION_COMMAND,
      createEnvelope(
        SEND_NOTIFICATION_COMMAND,
        { recipientType: "user", recipientUserId: ALICE, channels: [] },
        "nexus-todos",
      ),
    );
    await eventually(async () => {
      expect(await it_.broker.messageCount("notifications.send.dlq")).toBe(
        before + 1,
      );
    });
  });

  it("removes everything of a user nexus-user deleted, and nobody else's", async () => {
    for (const userId of [ALICE, BOB]) {
      await http()
        .put("/settings/email")
        .set(it_.as(userId))
        .send({ enabled: true })
        .expect(200);
      await http()
        .post("/push-subscription")
        .set(it_.as(userId))
        .send({
          endpoint: `https://push.example.com/${randomUUID()}`,
          p256dh: "key",
          auth: "auth",
        })
        .expect((r) => expect(r.status).toBeLessThan(300));
      await http()
        .post("/internal/notifications")
        .set(await it_.service("nexus-todos"))
        .send({
          recipientType: "user",
          recipientUserId: userId,
          channels: ["email"],
          message: { title: "hello", body: "x" },
        })
        .expect((r) => expect(r.status).toBeLessThan(300));
    }
    const bobBefore = await owned(BOB);
    expect(bobBefore.every((count) => count > 0)).toBe(true);

    await it_.broker.publishAs(
      "user",
      EVENTS_EXCHANGE,
      USER_DELETED,
      createEnvelope(USER_DELETED, { userId: ALICE }, "nexus-user"),
    );

    await eventually(async () => {
      expect(await owned(ALICE)).toEqual([0, 0, 0]);
    });
    expect(await owned(BOB)).toEqual(bobBefore);
  });

  it("keeps what a deleted user sent to others, without their id", async () => {
    const title = `from the admin ${randomUUID()}`;
    await http()
      .post("/admin/notifications")
      .set(it_.as(ADMIN))
      .send({
        recipientType: "user",
        recipientUserId: BOB,
        channels: ["email"],
        message: { title, body: "x" },
      })
      .expect((r) => expect(r.status).toBeLessThan(300));
    const sent = await it_.prisma.notification.findFirstOrThrow({
      where: { title },
    });
    expect(sent.senderId).toBe(ADMIN);

    await it_.broker.publishAs(
      "user",
      EVENTS_EXCHANGE,
      USER_DELETED,
      createEnvelope(USER_DELETED, { userId: ADMIN }, "nexus-user"),
    );

    await eventually(async () => {
      const row = await it_.prisma.notification.findUniqueOrThrow({
        where: { id: sent.id },
      });
      expect(row.senderId).toBeNull();
    });
  });

  it("parks a malformed user.user.deleted in its dead-letter queue", async () => {
    await it_.broker.publishAs(
      "user",
      EVENTS_EXCHANGE,
      USER_DELETED,
      createEnvelope(USER_DELETED, {}, "nexus-user"),
    );
    await eventually(async () => {
      expect(
        await it_.broker.messageCount("notifications.user-cleanup.dlq"),
      ).toBe(1);
    });
  });
});
