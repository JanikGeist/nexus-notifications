import {
  DelegationTokenService,
  resolveAuthzOptions,
} from "@janikgeist/nexus-authz";
import { DiscordChannelHandler } from "../../../src/channels/discord/discord.channel";
import type { ChannelHandler } from "../../../src/channels/channel.interface";
import type { Prisma, UserChannelSetting } from "@prisma/client";

function makeSetting(
  enabled: boolean,
  config: Prisma.JsonValue | null = null,
): UserChannelSetting {
  return {
    id: "s-1",
    userId: "u-1",
    channel: "discord",
    enabled,
    config,
    updatedAt: new Date(),
  };
}

const TOKENS = new DelegationTokenService(
  resolveAuthzOptions({
    serviceName: "nexus-notifications",
    secret: "test-secret-at-least-32-bytes-long!!",
    issuer: "http://auth.test",
  }),
);

/** The `aud` of the delegation token a request was sent with. */
function audienceOf(init: RequestInit | undefined): unknown {
  const headers = (init?.headers ?? {}) as Record<string, string>;
  const auth = headers["Authorization"] ?? headers["authorization"] ?? "";
  const payload = auth.slice(7).split(".")[1] ?? "";
  return (
    JSON.parse(Buffer.from(payload, "base64url").toString()) as {
      aud?: unknown;
    }
  ).aud;
}

describe("DiscordChannelHandler", () => {
  let handler: ChannelHandler;

  beforeEach(() => {
    handler = new DiscordChannelHandler(TOKENS);
    jest.restoreAllMocks();
  });

  describe("canSend", () => {
    it("returns false when setting is null", () => {
      expect(handler.canSend(null, [])).toBe(false);
    });

    it("returns false when setting.enabled is false", () => {
      expect(
        handler.canSend(
          makeSetting(false, {
            webhookUrl: "https://discord.com/api/webhooks/x",
          }),
          [],
        ),
      ).toBe(false);
    });

    it("returns false when enabled but webhookUrl is absent from config", () => {
      expect(handler.canSend(makeSetting(true, {}), [])).toBe(false);
    });

    it("returns false when enabled but config is null", () => {
      expect(handler.canSend(makeSetting(true, null), [])).toBe(false);
    });

    it("returns true when enabled and webhookUrl is set", () => {
      expect(
        handler.canSend(
          makeSetting(true, {
            webhookUrl: "https://discord.com/api/webhooks/123/abc",
          }),
          [],
        ),
      ).toBe(true);
    });
  });

  describe("send", () => {
    const setting = makeSetting(true, {
      webhookUrl: "https://discord.com/api/webhooks/123/abc",
    });
    const message = { title: "Alert", body: "Something happened" };
    const recipient = {
      userId: "u-1",
      email: "u@example.com",
      username: "alice",
    };

    it("fetches the photo from nexus-files with a token addressed to it", async () => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValueOnce(
          new Response(new Uint8Array([1, 2, 3]), {
            status: 200,
            headers: { "content-type": "image/png" },
          }),
        )
        .mockResolvedValue({ ok: true } as Response);

      await handler.send(
        message,
        { photoFileId: "f-1" },
        recipient,
        setting,
        [],
      );

      const [url, init] = fetchSpy.mock.calls[0]! as Parameters<typeof fetch>;
      expect(String(url)).toMatch(/\/internal\/files\/f-1\/stream$/);
      expect(audienceOf(init)).toBe("nexus-files");
    });

    it("POSTs to the webhook URL", async () => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValue({ ok: true } as Response);

      await handler.send(message, undefined, recipient, setting, []);

      expect(fetchSpy).toHaveBeenCalledWith(
        "https://discord.com/api/webhooks/123/abc",
        expect.objectContaining({ method: "POST" }),
      );
    });

    it('sends username "Nexus" in the payload', async () => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValue({ ok: true } as Response);

      await handler.send(message, undefined, recipient, setting, []);

      const [, options] = fetchSpy.mock.calls[0]! as Parameters<typeof fetch>;
      const body = JSON.parse(
        (options as RequestInit).body as string,
      ) as Record<string, unknown>;
      expect(body["username"]).toBe("Nexus");
    });

    it("formats default content as bold title + body", async () => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValue({ ok: true } as Response);

      await handler.send(message, undefined, recipient, setting, []);

      const [, options] = fetchSpy.mock.calls[0]! as Parameters<typeof fetch>;
      const body = JSON.parse(
        (options as RequestInit).body as string,
      ) as Record<string, unknown>;
      expect(body["content"]).toBe("**Alert**\nSomething happened");
    });

    it("uses override content when provided", async () => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValue({ ok: true } as Response);

      await handler.send(
        message,
        { content: "Custom content" },
        recipient,
        setting,
        [],
      );

      const [, options] = fetchSpy.mock.calls[0]! as Parameters<typeof fetch>;
      const body = JSON.parse(
        (options as RequestInit).body as string,
      ) as Record<string, unknown>;
      expect(body["content"]).toBe("Custom content");
    });

    it("includes embeds when provided in override", async () => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValue({ ok: true } as Response);
      const embeds = [{ title: "Embed title" }];

      await handler.send(message, { embeds }, recipient, setting, []);

      const [, options] = fetchSpy.mock.calls[0]! as Parameters<typeof fetch>;
      const body = JSON.parse(
        (options as RequestInit).body as string,
      ) as Record<string, unknown>;
      expect(body["embeds"]).toEqual(embeds);
    });

    it("omits embeds field when override has no embeds", async () => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValue({ ok: true } as Response);

      await handler.send(message, undefined, recipient, setting, []);

      const [, options] = fetchSpy.mock.calls[0]! as Parameters<typeof fetch>;
      const body = JSON.parse(
        (options as RequestInit).body as string,
      ) as Record<string, unknown>;
      expect(body).not.toHaveProperty("embeds");
    });

    it("throws when the webhook returns a non-OK response", async () => {
      jest.spyOn(global, "fetch").mockResolvedValue({
        ok: false,
        status: 400,
        text: () => Promise.resolve("Bad Request"),
      } as Response);

      await expect(
        handler.send(message, undefined, recipient, setting, []),
      ).rejects.toThrow("Discord delivery failed: 400");
    });

    it("throws when setting has no webhookUrl", async () => {
      const noUrlSetting = makeSetting(true, {});

      await expect(
        handler.send(message, undefined, recipient, noUrlSetting, []),
      ).rejects.toThrow("No Discord webhook URL configured for user");
    });
  });
});
