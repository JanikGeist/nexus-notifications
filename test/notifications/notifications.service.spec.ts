import { BadRequestException } from "@nestjs/common";
import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import { Prisma } from "@prisma/client";
import { NotificationsService } from "../../src/notifications/notifications.service";
import { notificationIdFor } from "../../src/notifications/notification-id";
import { PrismaService } from "../../src/prisma/prisma.service";
import { ChannelDispatcherService } from "../../src/channels/channel-dispatcher.service";
import { RealtimePublisher } from "../../src/live/realtime.publisher";
import { UserResolverService } from "../../src/user/user-resolver.service";
import type { RecipientContext } from "../../src/channels/channel.interface";

type NotificationWithChannels = Prisma.NotificationGetPayload<{
  include: { channels: true };
}>;

const RECIPIENT: RecipientContext = {
  userId: "u-1",
  email: "u@example.com",
  username: "alice",
};

function makeStoredNotification(recipientId = "u-1"): NotificationWithChannels {
  return {
    id: "notif-1",
    recipientId,
    senderId: null,
    title: "Hello",
    body: "World",
    payload: { email: { subject: "internal" } },
    data: null,
    contextKey: null,
    readAt: null,
    deletedAt: null,
    expiresAt: new Date(),
    createdAt: new Date(),
    channels: [{ id: "nc-1", notificationId: "notif-1", channel: "email" }],
  };
}

describe("NotificationsService", () => {
  let service: NotificationsService;
  let prisma: DeepMockProxy<PrismaService>;
  let dispatcher: jest.Mocked<ChannelDispatcherService>;
  let userResolver: jest.Mocked<UserResolverService>;
  let live: jest.Mocked<RealtimePublisher>;
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv, NOTIFICATION_TTL_DAYS: "30" };
    prisma = mockDeep<PrismaService>();
    dispatcher = {
      dispatch: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<ChannelDispatcherService>;
    userResolver = {
      resolveById: jest.fn(),
      resolveByRole: jest.fn(),
      resolveByIds: jest.fn(),
    } as unknown as jest.Mocked<UserResolverService>;
    live = {
      created: jest.fn().mockResolvedValue(undefined),
      read: jest.fn().mockResolvedValue(undefined),
      deleted: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<RealtimePublisher>;
    service = new NotificationsService(prisma, dispatcher, userResolver, live);

    prisma.notification.create.mockResolvedValue(makeStoredNotification());
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe("send — recipient resolution", () => {
    it('resolves a single user by ID for recipientType "user"', async () => {
      userResolver.resolveById.mockResolvedValue(RECIPIENT);

      await service.send(
        {
          recipientType: "user",
          recipientUserId: "u-1",
          channels: ["email"],
          message: { title: "Hello", body: "World" },
        },
        null,
      );

      expect(userResolver.resolveById).toHaveBeenCalledWith("u-1");
    });

    it('throws BadRequestException when recipientType is "user" but recipientUserId is absent', async () => {
      await expect(
        service.send(
          {
            recipientType: "user",
            channels: ["email"],
            message: { title: "Hi", body: "B" },
          },
          null,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('resolves users by role for recipientType "role"', async () => {
      userResolver.resolveByRole.mockResolvedValue([RECIPIENT]);

      await service.send(
        {
          recipientType: "role",
          recipientRole: "ROLE_ADMIN",
          channels: ["email"],
          message: { title: "Hi", body: "B" },
        },
        null,
      );

      expect(userResolver.resolveByRole).toHaveBeenCalledWith("ROLE_ADMIN");
    });

    it('throws BadRequestException when recipientType is "role" but recipientRole is absent', async () => {
      await expect(
        service.send(
          {
            recipientType: "role",
            channels: ["email"],
            message: { title: "Hi", body: "B" },
          },
          null,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('resolves multiple users by IDs for recipientType "users"', async () => {
      const r2: RecipientContext = {
        userId: "u-2",
        email: "b@example.com",
        username: "bob",
      };
      userResolver.resolveByIds.mockResolvedValue([RECIPIENT, r2]);

      await service.send(
        {
          recipientType: "users",
          recipientUserIds: ["u-1", "u-2"],
          channels: ["email"],
          message: { title: "Hi", body: "B" },
        },
        null,
      );

      expect(userResolver.resolveByIds).toHaveBeenCalledWith(["u-1", "u-2"]);
    });

    it("returns early without creating any records when role has no members", async () => {
      userResolver.resolveByRole.mockResolvedValue([]);

      await service.send(
        {
          recipientType: "role",
          recipientRole: "ROLE_NOBODY",
          channels: ["email"],
          message: { title: "Hi", body: "B" },
        },
        null,
      );

      expect(prisma.notification.create).not.toHaveBeenCalled();
      expect(dispatcher.dispatch).not.toHaveBeenCalled();
    });
  });

  describe("send — persistence and dispatch", () => {
    beforeEach(() => {
      userResolver.resolveById.mockResolvedValue(RECIPIENT);
    });

    it("creates a Notification row with correct fields", async () => {
      await service.send(
        {
          recipientType: "user",
          recipientUserId: "u-1",
          channels: ["email"],
          message: { title: "Hello", body: "World" },
          ttlDays: 7,
        },
        "sender-1",
      );

      expect(prisma.notification.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            recipientId: "u-1",
            senderId: "sender-1",
            title: "Hello",
            body: "World",
          }),
        }),
      );
    });

    it("creates NotificationChannel rows via nested create", async () => {
      await service.send(
        {
          recipientType: "user",
          recipientUserId: "u-1",
          channels: ["email", "discord"],
          message: { title: "Hi", body: "B" },
        },
        null,
      );

      const createCall = prisma.notification.create.mock.calls[0]![0];
      expect(
        (createCall.data.channels as { create: unknown[] }).create,
      ).toEqual([{ channel: "email" }, { channel: "discord" }]);
    });

    it("stores channelOverrides as the internal payload field", async () => {
      const overrides = { email: { subject: "Custom" } };

      await service.send(
        {
          recipientType: "user",
          recipientUserId: "u-1",
          channels: ["email"],
          message: { title: "Hi", body: "B" },
          channelOverrides: overrides,
        },
        null,
      );

      const createCall = prisma.notification.create.mock.calls[0]![0];
      expect(createCall.data.payload).toEqual(overrides);
    });

    it("never stores ntfy action buttons, but hands them to the dispatcher", async () => {
      const actions = [
        {
          action: "http",
          label: "Approve",
          url: "https://nexusofconstructs.de/api/mcp/approval-actions/a/approve",
          method: "POST",
          headers: { Authorization: "Bearer one-time" },
        },
      ];

      await service.send(
        {
          recipientType: "user",
          recipientUserId: "u-1",
          channels: ["ntfy"],
          message: { title: "Hi", body: "B" },
          channelOverrides: {
            ntfy: { click: "https://x.test/a", actions },
            browser: { url: "/a" },
          },
        },
        null,
      );

      const createCall = prisma.notification.create.mock.calls[0]![0];
      expect(createCall.data.payload).toEqual({
        ntfy: { click: "https://x.test/a" },
        browser: { url: "/a" },
      });
      expect(JSON.stringify(createCall.data)).not.toContain("one-time");
      expect(dispatcher.dispatch).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.anything(),
        { ntfy: { actions } },
      );
    });

    it("stores the data field separately from channelOverrides", async () => {
      const inboxData = { linkUrl: "/files/42", actionLabel: "View File" };

      await service.send(
        {
          recipientType: "user",
          recipientUserId: "u-1",
          channels: ["email"],
          message: { title: "Hi", body: "B" },
          data: inboxData,
        },
        null,
      );

      const createCall = prisma.notification.create.mock.calls[0]![0];
      expect(createCall.data.data).toEqual(inboxData);
    });

    it("uses NOTIFICATION_TTL_DAYS env var for expiry when ttlDays is not provided", async () => {
      process.env["NOTIFICATION_TTL_DAYS"] = "14";
      const before = Date.now();

      await service.send(
        {
          recipientType: "user",
          recipientUserId: "u-1",
          channels: ["email"],
          message: { title: "Hi", body: "B" },
        },
        null,
      );

      const createCall = prisma.notification.create.mock.calls[0]![0];
      const expiresAt = createCall.data.expiresAt as Date;
      const diffDays = (expiresAt.getTime() - before) / 86_400_000;
      expect(diffDays).toBeCloseTo(14, 0);
    });

    it("dispatches the created notification to the channel dispatcher", async () => {
      const stored = makeStoredNotification();
      prisma.notification.create.mockResolvedValue(stored);

      await service.send(
        {
          recipientType: "user",
          recipientUserId: "u-1",
          channels: ["email"],
          message: { title: "Hi", body: "B" },
        },
        null,
      );

      expect(dispatcher.dispatch).toHaveBeenCalledWith(
        stored,
        RECIPIENT,
        expect.any(Object),
        undefined,
      );
    });

    it("sends to every resolved recipient", async () => {
      const r2: RecipientContext = {
        userId: "u-2",
        email: "b@example.com",
        username: "bob",
      };
      userResolver.resolveByIds.mockResolvedValue([RECIPIENT, r2]);
      prisma.notification.create
        .mockResolvedValueOnce(makeStoredNotification("u-1"))
        .mockResolvedValueOnce(makeStoredNotification("u-2"));

      await service.send(
        {
          recipientType: "users",
          recipientUserIds: ["u-1", "u-2"],
          channels: ["email"],
          message: { title: "Hi", body: "B" },
        },
        null,
      );

      expect(prisma.notification.create).toHaveBeenCalledTimes(2);
      expect(dispatcher.dispatch).toHaveBeenCalledTimes(2);
    });
  });

  describe("send — idempotent per recipient", () => {
    const MESSAGE_ID = "8c4f2b1e-6d3a-4e5f-9a7b-1c2d3e4f5a6b";
    const r2: RecipientContext = {
      userId: "u-2",
      email: "b@example.com",
      username: "bob",
    };
    const dto = {
      recipientType: "users" as const,
      recipientUserIds: ["u-1", "u-2"],
      channels: ["email"],
      message: { title: "Hi", body: "B" },
    };
    const duplicate = () =>
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "5",
      });

    beforeEach(() => {
      userResolver.resolveByIds.mockResolvedValue([RECIPIENT, r2]);
    });

    it("derives each notification's id from the message id and the recipient", async () => {
      await service.send(dto, null, { messageId: MESSAGE_ID });

      const ids = prisma.notification.create.mock.calls.map(
        ([args]) => args.data.id,
      );
      expect(ids).toEqual([
        notificationIdFor(MESSAGE_ID, "u-1"),
        notificationIdFor(MESSAGE_ID, "u-2"),
      ]);
    });

    it("leaves the id to the database for a send without a message", async () => {
      await service.send(dto, null);

      for (const [args] of prisma.notification.create.mock.calls) {
        expect(args.data.id).toBeUndefined();
      }
    });

    it("skips a recipient a redelivery already stored, and notifies the rest", async () => {
      prisma.notification.create
        .mockRejectedValueOnce(duplicate())
        .mockResolvedValueOnce(makeStoredNotification("u-2"));

      await service.send(dto, null, { messageId: MESSAGE_ID });

      expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
      expect(dispatcher.dispatch).toHaveBeenCalledWith(
        expect.objectContaining({ recipientId: "u-2" }),
        r2,
        expect.any(Object),
        undefined,
      );
    });

    it("still fails on a duplicate when the send has no message id", async () => {
      prisma.notification.create.mockRejectedValueOnce(duplicate());

      await expect(service.send(dto, null)).rejects.toThrow(
        "Unique constraint",
      );
    });

    it("tries every recipient before failing, so a retry only redoes the failed ones", async () => {
      prisma.notification.create
        .mockRejectedValueOnce(new Error("deadlock"))
        .mockResolvedValueOnce(makeStoredNotification("u-2"));

      await expect(
        service.send(dto, null, { messageId: MESSAGE_ID }),
      ).rejects.toThrow("deadlock");
      expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
    });

    it("handles at most 5 recipients at a time", async () => {
      const many = Array.from({ length: 12 }, (_, i) => ({
        ...RECIPIENT,
        userId: `u-${i}`,
      }));
      userResolver.resolveByIds.mockResolvedValue(many);
      let running = 0;
      let peak = 0;
      dispatcher.dispatch.mockImplementation(async () => {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running -= 1;
      });

      await service.send(
        { ...dto, recipientUserIds: many.map((r) => r.userId) },
        null,
        { messageId: MESSAGE_ID },
      );

      expect(dispatcher.dispatch).toHaveBeenCalledTimes(12);
      expect(peak).toBe(5);
    });
  });

  describe("listForUser", () => {
    beforeEach(() => {
      prisma.notification.findMany.mockResolvedValue([]);
      prisma.notification.count.mockResolvedValue(0);
    });

    it("returns notifications and total count", async () => {
      const notifs = [makeStoredNotification()];
      prisma.notification.findMany.mockResolvedValue(notifs);
      prisma.notification.count.mockResolvedValue(1);

      const result = await service.listForUser("u-1", {});

      expect(result.total).toBe(1);
      expect(result.notifications).toHaveLength(1);
    });

    it("strips the payload field from returned notifications", async () => {
      prisma.notification.findMany.mockResolvedValue([
        makeStoredNotification(),
      ]);
      prisma.notification.count.mockResolvedValue(1);

      const result = await service.listForUser("u-1", {});

      expect(result.notifications[0]).not.toHaveProperty("payload");
    });

    it("includes the data field in returned notifications", async () => {
      const notif = {
        ...makeStoredNotification(),
        data: { linkUrl: "/files/1" },
      };
      prisma.notification.findMany.mockResolvedValue([notif]);
      prisma.notification.count.mockResolvedValue(1);

      const result = await service.listForUser("u-1", {});

      expect(result.notifications[0]!.data).toEqual({ linkUrl: "/files/1" });
    });

    it("filters by recipientId, non-deleted, and not expired", async () => {
      await service.listForUser("u-1", {});

      const call = prisma.notification.findMany.mock.calls[0]![0];
      expect(call?.where).toMatchObject({
        recipientId: "u-1",
        deletedAt: null,
        expiresAt: { gt: expect.any(Date) },
      });
    });

    it('adds readAt: null filter when filter is "unread"', async () => {
      await service.listForUser("u-1", { filter: "unread" });

      const call = prisma.notification.findMany.mock.calls[0]![0];
      expect(call?.where).toMatchObject({ readAt: null });
    });

    it('does not add readAt filter when filter is "all"', async () => {
      await service.listForUser("u-1", { filter: "all" });

      const call = prisma.notification.findMany.mock.calls[0]![0];
      expect(call?.where).not.toHaveProperty("readAt");
    });

    it("applies pagination via skip and take", async () => {
      await service.listForUser("u-1", { page: 3, limit: 10 });

      const call = prisma.notification.findMany.mock.calls[0]![0];
      expect(call?.skip).toBe(20);
      expect(call?.take).toBe(10);
    });
  });

  describe("markRead", () => {
    it("sets readAt on the notification owned by the user", async () => {
      prisma.notification.update.mockResolvedValue(makeStoredNotification());

      await service.markRead("notif-1", "u-1");

      expect(prisma.notification.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "notif-1", recipientId: "u-1", deletedAt: null },
          data: { readAt: expect.any(Date) },
        }),
      );
    });

    it("strips payload from the returned notification", async () => {
      prisma.notification.update.mockResolvedValue(makeStoredNotification());

      const result = await service.markRead("notif-1", "u-1");

      expect(result).not.toHaveProperty("payload");
    });
  });

  describe("live updates", () => {
    it("publishes a created notification to the recipient after the write", async () => {
      userResolver.resolveById.mockResolvedValue(RECIPIENT);

      await service.send(
        {
          recipientType: "user",
          recipientUserId: "u-1",
          channels: ["email"],
          message: { title: "Hello", body: "World" },
        },
        null,
      );

      expect(live.created).toHaveBeenCalledWith(
        expect.objectContaining({ id: "notif-1", recipientId: "u-1" }),
      );
    });

    it("publishes read, unread and delete changes for the user's own ids", async () => {
      prisma.notification.update.mockResolvedValue(makeStoredNotification());
      prisma.notification.updateMany.mockResolvedValue({ count: 1 });

      await service.markRead("notif-1", "u-1");
      await service.markUnread("notif-1", "u-1");
      await service.bulkMarkRead(["notif-1"], "u-1");
      await service.markAllRead("u-1");
      await service.softDelete("notif-1", "u-1");
      await service.bulkDelete(["notif-1", "notif-2"], "u-1");

      expect(live.read).toHaveBeenCalledWith("u-1", ["notif-1"], null);
      expect(live.read).toHaveBeenCalledWith(
        "u-1",
        ["notif-1"],
        expect.any(Date),
      );
      expect(live.read).toHaveBeenCalledWith("u-1", null, expect.any(Date));
      expect(live.deleted).toHaveBeenCalledWith("u-1", ["notif-1"]);
      expect(live.deleted).toHaveBeenCalledWith("u-1", ["notif-1", "notif-2"]);
    });

    it("publishes nothing when the write itself failed", async () => {
      prisma.notification.update.mockRejectedValue(new Error("not found"));

      await expect(service.softDelete("x", "u-1")).rejects.toThrow();

      expect(live.deleted).not.toHaveBeenCalled();
    });
  });

  describe("markAllRead", () => {
    it("bulk-updates all unread notifications for the user", async () => {
      prisma.notification.updateMany.mockResolvedValue({ count: 5 });

      await service.markAllRead("u-1");

      expect(prisma.notification.updateMany).toHaveBeenCalledWith({
        where: { recipientId: "u-1", readAt: null, deletedAt: null },
        data: { readAt: expect.any(Date) },
      });
    });
  });

  describe("softDelete", () => {
    it("sets deletedAt on the notification owned by the user", async () => {
      prisma.notification.update.mockResolvedValue(makeStoredNotification());

      await service.softDelete("notif-1", "u-1");

      expect(prisma.notification.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "notif-1", recipientId: "u-1", deletedAt: null },
          data: { deletedAt: expect.any(Date) },
        }),
      );
    });
  });

  describe("countUnread", () => {
    it("counts unread, non-deleted, non-expired notifications for the user", async () => {
      prisma.notification.count.mockResolvedValue(3);

      const result = await service.countUnread("u-1");

      expect(result).toBe(3);
      expect(prisma.notification.count).toHaveBeenCalledWith({
        where: {
          recipientId: "u-1",
          readAt: null,
          deletedAt: null,
          expiresAt: { gt: expect.any(Date) },
        },
      });
    });
  });
});
