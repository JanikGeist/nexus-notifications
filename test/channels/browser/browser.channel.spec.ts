import * as https from "node:https";
import { BlockedUrlError } from "@nexusofconstructs/http/safe-fetch";
import { InternalServerErrorException, Logger } from "@nestjs/common";
import * as webPush from "web-push";
import { BrowserChannelHandler } from "../../../src/channels/browser/browser.channel";
import { PushEndpointValidator } from "../../../src/channels/browser/push-endpoint.validator";
import type { UserChannelSetting, WebPushSubscription } from "@prisma/client";
import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import type { PrismaService } from "../../../src/prisma/prisma.service";

jest.mock("web-push");
const mockedWebPush = jest.mocked(webPush);

function makeSetting(enabled: boolean): UserChannelSetting {
  return {
    id: "s-1",
    userId: "u-1",
    channel: "browser",
    enabled,
    config: null,
    updatedAt: new Date(),
  };
}

function makeSub(endpoint: string): WebPushSubscription {
  return {
    id: `sub-${endpoint}`,
    userId: "u-1",
    endpoint,
    p256dh: "p256dh-key",
    auth: "auth-key",
    createdAt: new Date(),
  };
}

const originalEnv = process.env;

describe("BrowserChannelHandler", () => {
  let handler: BrowserChannelHandler;
  let prisma: DeepMockProxy<PrismaService>;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      VAPID_PUBLIC_KEY: "BPublicKey",
      VAPID_PRIVATE_KEY: "private-key",
      VAPID_SUBJECT: "mailto:admin@example.com",
    };
    // push.example.com stands in for a real push service on a public address.
    prisma = mockDeep<PrismaService>();
    handler = new BrowserChannelHandler(
      new PushEndpointValidator(async () => ["93.184.216.34"]),
      prisma,
    );
    mockedWebPush.sendNotification.mockResolvedValue(
      {} as Awaited<ReturnType<typeof webPush.sendNotification>>,
    );
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.clearAllMocks();
  });

  describe("canSend", () => {
    it("returns true when setting is null and subscriptions exist", () => {
      expect(handler.canSend(null, [makeSub("https://push.example.com")])).toBe(
        true,
      );
    });

    it("returns false when there are no subscriptions", () => {
      expect(handler.canSend(null, [])).toBe(false);
    });

    it("returns false when setting.enabled is false even with subscriptions", () => {
      expect(
        handler.canSend(makeSetting(false), [
          makeSub("https://push.example.com"),
        ]),
      ).toBe(false);
    });

    it("returns true when setting.enabled is true and subscriptions exist", () => {
      expect(
        handler.canSend(makeSetting(true), [
          makeSub("https://push.example.com"),
        ]),
      ).toBe(true);
    });
  });

  describe("send", () => {
    const message = { title: "Push test", body: "Hello" };
    const recipient = {
      userId: "u-1",
      email: "u@example.com",
      username: "alice",
    };
    const subs = [makeSub("https://push.a.com"), makeSub("https://push.b.com")];

    it("calls setVapidDetails before sending", async () => {
      await handler.send(message, undefined, recipient, null, subs);

      expect(mockedWebPush.setVapidDetails).toHaveBeenCalledWith(
        "mailto:admin@example.com",
        "BPublicKey",
        "private-key",
      );
    });

    it("sends a push to every subscription", async () => {
      await handler.send(message, undefined, recipient, null, subs);

      expect(mockedWebPush.sendNotification).toHaveBeenCalledTimes(2);
      const endpoints = mockedWebPush.sendNotification.mock.calls.map(
        ([sub]) => sub.endpoint,
      );
      expect(endpoints).toEqual(["https://push.a.com", "https://push.b.com"]);
    });

    /**
     * The validator's lookup and web-push's connect are two resolutions; the
     * safe agent makes the connect dial only an address it checked itself, so
     * an endpoint host rebinding to a private address in between is refused.
     */
    it("sends through the SSRF-safe agent", async () => {
      await handler.send(message, undefined, recipient, null, subs);

      for (const [, , options] of mockedWebPush.sendNotification.mock.calls) {
        expect(options?.agent).toBeInstanceOf(https.Agent);
      }
      const agents = mockedWebPush.sendNotification.mock.calls.map(
        ([, , options]) => options?.agent,
      );
      expect(new Set(agents).size).toBe(1);

      // And it is the safe one: a plain https.Agent would start connecting.
      const agent = agents[0] as https.Agent;
      const refused = await new Promise<Error | null>((resolve) => {
        const socket = agent.createConnection(
          { host: "10.0.0.1", port: 443 },
          (err) => resolve(err),
        );
        if (socket) {
          socket.destroy();
          resolve(null);
        }
      });
      expect(refused).toBeInstanceOf(BlockedUrlError);
    });

    it("fails the send instead of skipping when the host doesn't resolve", async () => {
      const offline = new BrowserChannelHandler(
        new PushEndpointValidator(async () => {
          throw new Error("EAI_AGAIN");
        }),
        prisma,
      );

      await expect(
        offline.send(message, undefined, recipient, null, [
          makeSub("https://push.a.com"),
        ]),
      ).rejects.toThrow("does not resolve");
      expect(mockedWebPush.sendNotification).not.toHaveBeenCalled();
    });

    it("never calls a stored endpoint on an internal address", async () => {
      await handler.send(message, undefined, recipient, null, [
        makeSub("https://push.a.com"),
        makeSub("https://127.0.0.1/"),
        makeSub("https://redis/"),
      ]);

      const endpoints = mockedWebPush.sendNotification.mock.calls.map(
        ([sub]) => sub.endpoint,
      );
      expect(endpoints).toEqual(["https://push.a.com"]);
    });

    it("sends a JSON payload with title and body", async () => {
      await handler.send(message, undefined, recipient, null, [
        makeSub("https://push.a.com"),
      ]);

      const [, payload] = mockedWebPush.sendNotification.mock
        .calls[0]! as Parameters<typeof webPush.sendNotification>;
      const parsed = JSON.parse(payload as string) as Record<string, unknown>;
      expect(parsed).toMatchObject({ title: "Push test", body: "Hello" });
    });

    it("applies title/body/icon overrides from channelOverrides", async () => {
      await handler.send(
        message,
        { title: "Override Title", body: "Override Body", icon: "/icon.png" },
        recipient,
        null,
        [makeSub("https://push.a.com")],
      );

      const [, payload] = mockedWebPush.sendNotification.mock
        .calls[0]! as Parameters<typeof webPush.sendNotification>;
      const parsed = JSON.parse(payload as string) as Record<string, unknown>;
      expect(parsed).toMatchObject({
        title: "Override Title",
        body: "Override Body",
        icon: "/icon.png",
      });
    });

    it.each([
      ["/ai/approvals/123", "/ai/approvals/123"],
      ["https://evil.example/x", undefined],
      ["//evil.example/x", undefined],
      ["/\\evil.example", undefined],
    ])(
      "passes the click URL %s only when it is a path on the app",
      async (url, expected) => {
        await handler.send(message, { url }, recipient, null, [
          makeSub("https://push.a.com"),
        ]);
        const [, payload] = mockedWebPush.sendNotification.mock
          .calls[0]! as Parameters<typeof webPush.sendNotification>;
        expect((JSON.parse(payload as string) as { url?: string }).url).toBe(
          expected,
        );
      },
    );

    it("throws InternalServerErrorException when VAPID keys are not configured", async () => {
      delete process.env["VAPID_PUBLIC_KEY"];

      await expect(
        handler.send(message, undefined, recipient, null, subs),
      ).rejects.toThrow(InternalServerErrorException);
    });

    it("fails when every device fails, without the endpoint in the error", async () => {
      mockedWebPush.sendNotification.mockRejectedValue(
        new Error("connect to https://push.a.com/secret-path"),
      );

      const sent = handler.send(message, undefined, recipient, null, [
        { ...makeSub("https://push.a.com"), id: "sub-1" },
      ]);

      await expect(sent).rejects.toThrow(
        "Web Push failed for subscription sub-1",
      );
      await expect(sent).rejects.not.toThrow("push.a.com");
    });

    it("counts as sent when one device fails and another takes it", async () => {
      mockedWebPush.sendNotification
        .mockRejectedValueOnce(new Error("Push failed"))
        .mockResolvedValueOnce(
          {} as Awaited<ReturnType<typeof webPush.sendNotification>>,
        );

      await expect(
        handler.send(message, undefined, recipient, null, subs),
      ).resolves.toBeUndefined();
      expect(mockedWebPush.sendNotification).toHaveBeenCalledTimes(2);
    });

    it("sends with a 10 s timeout", async () => {
      await handler.send(message, undefined, recipient, null, subs);

      for (const [, , options] of mockedWebPush.sendNotification.mock.calls) {
        expect(options?.timeout).toBe(10_000);
      }
    });

    it.each([404, 410])(
      "deletes a subscription the push service answers %i for",
      async (status) => {
        mockedWebPush.sendNotification.mockRejectedValueOnce(
          Object.assign(new Error("Received unexpected response code"), {
            statusCode: status,
            endpoint: "https://push.a.com",
          }),
        );

        await handler.send(message, undefined, recipient, null, subs);

        expect(prisma.webPushSubscription.deleteMany).toHaveBeenCalledWith({
          where: { id: "sub-https://push.a.com" },
        });
        expect(prisma.webPushSubscription.deleteMany).toHaveBeenCalledTimes(1);
      },
    );

    it("keeps a subscription on any other failure", async () => {
      mockedWebPush.sendNotification.mockRejectedValueOnce(
        Object.assign(new Error("Received unexpected response code"), {
          statusCode: 500,
        }),
      );

      await handler.send(message, undefined, recipient, null, subs);

      expect(prisma.webPushSubscription.deleteMany).not.toHaveBeenCalled();
    });

    it("logs the subscription id, never the endpoint", async () => {
      const logged: string[] = [];
      const error = jest
        .spyOn(Logger.prototype, "error")
        .mockImplementation((m: unknown) => void logged.push(String(m)));
      const warn = jest
        .spyOn(Logger.prototype, "warn")
        .mockImplementation((m: unknown) => void logged.push(String(m)));
      mockedWebPush.sendNotification
        .mockRejectedValueOnce(
          Object.assign(new Error("https://push.a.com said no"), {
            statusCode: 410,
          }),
        )
        .mockRejectedValueOnce(new Error("connect to https://push.b.com"));

      const anonymous = subs.map((sub, i) => ({ ...sub, id: `sub-${i}` }));
      await handler
        .send(message, undefined, recipient, null, anonymous)
        .catch(() => undefined);

      expect(logged.length).toBeGreaterThan(0);
      for (const line of logged) {
        expect(line).not.toMatch(/push\.[ab]\.com/);
      }
      error.mockRestore();
      warn.mockRestore();
    });
  });
});
