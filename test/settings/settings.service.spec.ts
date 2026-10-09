import { BadRequestException } from "@nestjs/common";
import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import { Prisma } from "@prisma/client";
import { SettingsService } from "../../src/settings/settings.service";
import { PrismaService } from "../../src/prisma/prisma.service";
import { PushEndpointValidator } from "../../src/channels/browser/push-endpoint.validator";

describe("SettingsService", () => {
  let service: SettingsService;
  let prisma: DeepMockProxy<PrismaService>;
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    prisma = mockDeep<PrismaService>();
    service = new SettingsService(
      prisma,
      new PushEndpointValidator(async () => ["93.184.216.34"]),
    );
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe("getChannelSettings", () => {
    it("returns all channel settings for the user", async () => {
      const rows = [
        {
          id: "s-1",
          userId: "u-1",
          channel: "email",
          enabled: true,
          config: null,
          updatedAt: new Date(),
        },
      ];
      prisma.userChannelSetting.findMany.mockResolvedValue(rows);

      const result = await service.getChannelSettings("u-1");

      expect(result).toEqual(rows);
      expect(prisma.userChannelSetting.findMany).toHaveBeenCalledWith({
        where: { userId: "u-1" },
      });
    });
  });

  describe("upsertChannelSetting", () => {
    it("upserts a setting with config", async () => {
      const row = {
        id: "s-1",
        userId: "u-1",
        channel: "discord",
        enabled: true,
        config: { webhookUrl: "https://discord.com/api/webhooks/123/abc" },
        updatedAt: new Date(),
      };
      prisma.userChannelSetting.upsert.mockResolvedValue(row);

      const result = await service.upsertChannelSetting("u-1", "discord", {
        enabled: true,
        config: { webhookUrl: "https://discord.com/api/webhooks/123/abc" },
      });

      expect(result).toEqual(row);
      expect(prisma.userChannelSetting.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId_channel: { userId: "u-1", channel: "discord" } },
          create: expect.objectContaining({
            userId: "u-1",
            channel: "discord",
            enabled: true,
          }),
          update: expect.objectContaining({ enabled: true }),
        }),
      );
    });

    it("throws BadRequestException for a Discord webhook URL not on discord.com", async () => {
      await expect(
        service.upsertChannelSetting("u-1", "discord", {
          enabled: true,
          config: { webhookUrl: "https://evil.com/steal" },
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("throws BadRequestException for an internal Docker URL as Discord webhook", async () => {
      await expect(
        service.upsertChannelSetting("u-1", "discord", {
          enabled: true,
          config: { webhookUrl: "http://mysql:3306" },
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("accepts a valid discord.com webhook URL", async () => {
      const row = {
        id: "s-1",
        userId: "u-1",
        channel: "discord",
        enabled: true,
        config: { webhookUrl: "https://discord.com/api/webhooks/123/abc" },
        updatedAt: new Date(),
      };
      prisma.userChannelSetting.upsert.mockResolvedValue(row);

      await expect(
        service.upsertChannelSetting("u-1", "discord", {
          enabled: true,
          config: { webhookUrl: "https://discord.com/api/webhooks/123/abc" },
        }),
      ).resolves.toEqual(row);
    });

    it("throws BadRequestException for an ntfy topic with illegal characters", async () => {
      await expect(
        service.upsertChannelSetting("u-1", "ntfy", {
          enabled: true,
          config: { topic: "nexus/alice" },
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("accepts a valid ntfy topic", async () => {
      const row = {
        id: "s-1",
        userId: "u-1",
        channel: "ntfy",
        enabled: true,
        config: { topic: "nexus_alice" },
        updatedAt: new Date(),
      };
      prisma.userChannelSetting.upsert.mockResolvedValue(row);

      await expect(
        service.upsertChannelSetting("u-1", "ntfy", {
          enabled: true,
          config: { topic: "nexus_alice" },
        }),
      ).resolves.toEqual(row);
    });

    it("does not validate webhookUrl for non-discord channels", async () => {
      const row = {
        id: "s-1",
        userId: "u-1",
        channel: "custom",
        enabled: true,
        config: { webhookUrl: "http://internal:8080" },
        updatedAt: new Date(),
      };
      prisma.userChannelSetting.upsert.mockResolvedValue(row);

      await expect(
        service.upsertChannelSetting("u-1", "custom", {
          enabled: true,
          config: { webhookUrl: "http://internal:8080" },
        }),
      ).resolves.toEqual(row);
    });

    it("uses Prisma.DbNull when config is omitted", async () => {
      const row = {
        id: "s-1",
        userId: "u-1",
        channel: "email",
        enabled: false,
        config: null,
        updatedAt: new Date(),
      };
      prisma.userChannelSetting.upsert.mockResolvedValue(row);

      await service.upsertChannelSetting("u-1", "email", { enabled: false });

      const call = prisma.userChannelSetting.upsert.mock.calls[0]![0];
      expect(call.create.config).toBe(Prisma.DbNull);
      expect(call.update.config).toBe(Prisma.DbNull);
    });
  });

  describe("registerPushSubscription", () => {
    it("upserts a push subscription", async () => {
      const row = {
        id: "sub-1",
        userId: "u-1",
        endpoint: "https://push.example.com",
        p256dh: "key",
        auth: "auth",
        createdAt: new Date(),
      };
      prisma.webPushSubscription.upsert.mockResolvedValue(row);

      const result = await service.registerPushSubscription("u-1", {
        endpoint: "https://push.example.com",
        p256dh: "key",
        auth: "auth",
      });

      expect(result).toEqual(row);
      expect(prisma.webPushSubscription.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId_endpoint: {
              userId: "u-1",
              endpoint: "https://push.example.com",
            },
          },
        }),
      );
    });
  });

  describe("registerPushSubscription with a non-public endpoint", () => {
    it.each([
      "https://127.0.0.1/",
      "https://redis/",
      "http://push.example.com",
    ])("refuses %s with 400 and stores nothing", async (endpoint) => {
      await expect(
        service.registerPushSubscription("u-1", {
          endpoint,
          p256dh: "key",
          auth: "auth",
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.webPushSubscription.upsert).not.toHaveBeenCalled();
    });
  });

  describe("removePushSubscription", () => {
    it("deletes the subscription for the given user and endpoint", async () => {
      prisma.webPushSubscription.deleteMany.mockResolvedValue({ count: 1 });

      await service.removePushSubscription("u-1", "https://push.example.com");

      expect(prisma.webPushSubscription.deleteMany).toHaveBeenCalledWith({
        where: { userId: "u-1", endpoint: "https://push.example.com" },
      });
    });
  });

  describe("getVapidPublicKey", () => {
    it("returns the VAPID_PUBLIC_KEY env var", () => {
      process.env["VAPID_PUBLIC_KEY"] = "BTest123";
      expect(service.getVapidPublicKey()).toBe("BTest123");
    });

    it("returns empty string when env var is not set", () => {
      delete process.env["VAPID_PUBLIC_KEY"];
      expect(service.getVapidPublicKey()).toBe("");
    });
  });
});
