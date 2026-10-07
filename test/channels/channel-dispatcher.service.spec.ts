import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import { ChannelDispatcherService } from "../../src/channels/channel-dispatcher.service";
import type {
  ChannelHandler,
  RecipientContext,
} from "../../src/channels/channel.interface";
import { PrismaService } from "../../src/prisma/prisma.service";
import { SseService } from "../../src/stream/sse.service";
import type { Prisma } from "@prisma/client";

type NotificationWithChannels = Prisma.NotificationGetPayload<{
  include: { channels: true };
}>;

function makeNotification(
  channels: string[],
  payload: Prisma.JsonValue | null = null,
): NotificationWithChannels {
  return {
    id: "notif-1",
    recipientId: "u-1",
    senderId: null,
    title: "Test Title",
    body: "Test Body",
    payload,
    data: null,
    contextKey: null,
    readAt: null,
    deletedAt: null,
    expiresAt: new Date(),
    createdAt: new Date(),
    channels: channels.map((channel, i) => ({
      id: `nc-${i}`,
      notificationId: "notif-1",
      channel,
    })),
  };
}

function makeHandler(channel: string, canSend = true): ChannelHandler {
  return {
    channel,
    label: channel,
    canSend: jest.fn().mockReturnValue(canSend),
    send: jest.fn().mockResolvedValue(undefined),
  };
}

const RECIPIENT: RecipientContext = {
  userId: "u-1",
  email: "u@example.com",
  username: "alice",
};

describe("ChannelDispatcherService", () => {
  let prisma: DeepMockProxy<PrismaService>;
  let sse: jest.Mocked<SseService>;
  let emailHandler: ChannelHandler;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    sse = {
      emit: jest.fn(),
      subscribe: jest.fn(),
    } as unknown as jest.Mocked<SseService>;
    emailHandler = makeHandler("email");

    prisma.userChannelSetting.findMany.mockResolvedValue([]);
    prisma.webPushSubscription.findMany.mockResolvedValue([]);
    prisma.notificationDelivery.create.mockResolvedValue({
      id: "del-1",
      notificationChannelId: "nc-0",
      status: "pending",
      attempts: 1,
      lastError: null,
      sentAt: null,
      createdAt: new Date(),
    });
    prisma.notificationDelivery.update.mockResolvedValue({} as never);
  });

  function makeService(handlers: ChannelHandler[] = [emailHandler]) {
    return new ChannelDispatcherService(handlers, prisma, sse);
  }

  describe("successful delivery", () => {
    it("creates a delivery row, calls handler.send, then marks it sent", async () => {
      const notification = makeNotification(["email"]);
      const service = makeService();

      await service.dispatch(notification, RECIPIENT);

      expect(prisma.notificationDelivery.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: "pending", attempts: 1 }),
        }),
      );
      expect(emailHandler.send).toHaveBeenCalledWith(
        { title: "Test Title", body: "Test Body" },
        undefined,
        RECIPIENT,
        null,
        [],
      );
      expect(prisma.notificationDelivery.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: "sent" }),
        }),
      );
    });

    it("passes the channel-specific payload override to the handler", async () => {
      const notification = makeNotification(["email"], {
        email: { subject: "Custom" },
      } as Prisma.JsonValue);
      const service = makeService();

      await service.dispatch(notification, RECIPIENT);

      expect(emailHandler.send).toHaveBeenCalledWith(
        expect.anything(),
        { subject: "Custom" },
        expect.anything(),
        null,
        [],
      );
    });

    it("merges transient fields (never stored) into the channel override", async () => {
      const notification = makeNotification(["email"], {
        email: { subject: "Custom" },
      } as Prisma.JsonValue);
      const service = makeService();

      await service.dispatch(notification, RECIPIENT, undefined, {
        email: { secret: "only-in-memory" },
      });

      expect(emailHandler.send).toHaveBeenCalledWith(
        expect.anything(),
        { subject: "Custom", secret: "only-in-memory" },
        expect.anything(),
        null,
        [],
      );
    });

    it("passes the resolved UserChannelSetting to the handler", async () => {
      const setting = {
        id: "s-1",
        userId: "u-1",
        channel: "email",
        enabled: true,
        config: null,
        updatedAt: new Date(),
      };
      prisma.userChannelSetting.findMany.mockResolvedValue([setting]);
      const notification = makeNotification(["email"]);
      const service = makeService();

      await service.dispatch(notification, RECIPIENT);

      expect(emailHandler.send).toHaveBeenCalledWith(
        expect.anything(),
        undefined,
        RECIPIENT,
        setting,
        [],
      );
    });

    it("emits an SSE event to the recipient after all channels complete", async () => {
      const notification = makeNotification(["email"]);
      const service = makeService();

      await service.dispatch(notification, RECIPIENT);

      expect(sse.emit).toHaveBeenCalledWith("u-1", notification);
    });
  });

  describe("skipped delivery", () => {
    it('creates a "skipped" delivery row when canSend returns false', async () => {
      const blockedHandler = makeHandler("email", false);
      const service = makeService([blockedHandler]);

      await service.dispatch(makeNotification(["email"]), RECIPIENT);

      expect(prisma.notificationDelivery.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: "skipped" }),
        }),
      );
      expect(blockedHandler.send).not.toHaveBeenCalled();
    });
  });

  describe("failed delivery", () => {
    it("marks the delivery as failed when handler.send throws", async () => {
      (emailHandler.send as jest.Mock).mockRejectedValue(
        new Error("SMTP timeout"),
      );
      const service = makeService();

      await service.dispatch(makeNotification(["email"]), RECIPIENT);

      expect(prisma.notificationDelivery.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: "failed",
            lastError: "Error: SMTP timeout",
          }),
        }),
      );
    });

    it("still emits SSE and dispatches other channels when one channel fails", async () => {
      const discordHandler = makeHandler("discord");
      (emailHandler.send as jest.Mock).mockRejectedValue(
        new Error("Email down"),
      );
      const service = makeService([emailHandler, discordHandler]);

      await service.dispatch(makeNotification(["email", "discord"]), RECIPIENT);

      expect(discordHandler.send).toHaveBeenCalled();
      expect(sse.emit).toHaveBeenCalled();
    });
  });

  describe("missing handler", () => {
    it("silently skips a channel that has no registered handler", async () => {
      const service = makeService([]);

      await expect(
        service.dispatch(makeNotification(["sms"]), RECIPIENT),
      ).resolves.not.toThrow();
      expect(prisma.notificationDelivery.create).not.toHaveBeenCalled();
    });
  });

  describe("browser channel subscriptions", () => {
    it('queries webPushSubscription when "browser" is in the channel list', async () => {
      const browserHandler = makeHandler("browser");
      const service = makeService([browserHandler]);

      await service.dispatch(makeNotification(["browser"]), RECIPIENT);

      expect(prisma.webPushSubscription.findMany).toHaveBeenCalledWith({
        where: { userId: "u-1" },
      });
    });

    it('does not query webPushSubscription when "browser" is not in the channel list', async () => {
      const service = makeService([emailHandler]);

      await service.dispatch(makeNotification(["email"]), RECIPIENT);

      expect(prisma.webPushSubscription.findMany).not.toHaveBeenCalled();
    });

    it("passes subscriptions to the browser handler", async () => {
      const sub = {
        id: "sub-1",
        userId: "u-1",
        endpoint: "https://push.example.com",
        p256dh: "key",
        auth: "auth",
        createdAt: new Date(),
      };
      prisma.webPushSubscription.findMany.mockResolvedValue([sub]);
      const browserHandler = makeHandler("browser");
      const service = makeService([browserHandler]);

      await service.dispatch(makeNotification(["browser"]), RECIPIENT);

      expect(browserHandler.send).toHaveBeenCalledWith(
        expect.anything(),
        undefined,
        RECIPIENT,
        null,
        [sub],
      );
    });
  });
});
