import { fakeServiceTokens } from "@nexusofconstructs/authz/testing";
import * as safeFetchModule from "@nexusofconstructs/http/safe-fetch";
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

jest.mock("@nexusofconstructs/http/safe-fetch", () => {
  const actual = jest.requireActual<typeof safeFetchModule>(
    "@nexusofconstructs/http/safe-fetch",
  );
  return { ...actual, safeFetch: jest.fn() };
});
const safeFetch = safeFetchModule.safeFetch as jest.MockedFunction<
  typeof safeFetchModule.safeFetch
>;

function webhookResponse(
  status = 204,
  body = "",
): safeFetchModule.SafeFetchResponse {
  return {
    url: "https://discord.com/api/webhooks/123/abc",
    status,
    ok: status >= 200 && status < 300,
    headers: {},
    contentType: "application/json",
    body: Buffer.from(body),
  };
}

/** The JSON payload of the n-th webhook POST. */
function postedJson(call = 0): Record<string, unknown> {
  const options = safeFetch.mock.calls[call]![1];
  return JSON.parse(options.body as string) as Record<string, unknown>;
}

const TOKENS = fakeServiceTokens();

/** The service the request's token was addressed to. */
function audienceOf(init: RequestInit | undefined): unknown {
  return TOKENS.audienceOf(init?.headers);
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

    beforeEach(() => {
      safeFetch.mockReset();
      safeFetch.mockResolvedValue(webhookResponse());
    });

    it("fetches the photo from nexus-files with a token addressed to it", async () => {
      const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValueOnce(
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
      );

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
      // The photo goes to the webhook as multipart, through the safe fetch.
      const [webhook, options] = safeFetch.mock.calls[0]!;
      expect(webhook).toBe("https://discord.com/api/webhooks/123/abc");
      const contentType = options.headers?.["content-type"] ?? "";
      const boundary = /^multipart\/form-data; boundary=(.+)$/.exec(
        contentType,
      )?.[1];
      expect(boundary).toBeDefined();
      // The bytes Discord gets: both parts, framed by the announced boundary.
      const body = Buffer.from(options.body as Uint8Array).toString("latin1");
      expect(body.startsWith(`--${boundary}\r\n`)).toBe(true);
      expect(body.trimEnd().endsWith(`--${boundary}--`)).toBe(true);
      const payload = /name="payload_json"\r\n\r\n(.*)\r\n/.exec(body)?.[1];
      expect(JSON.parse(payload ?? "null")).toMatchObject({
        username: "Nexus",
        embeds: [{ title: "Alert", image: { url: "attachment://photo" } }],
      });
      expect(body).toContain(
        'name="files[0]"; filename="photo"\r\nContent-Type: image/png\r\n\r\n\x01\x02\x03\r\n',
      );
    });

    it("bounds the photo fetch and the webhook call with a 10 s timeout", async () => {
      const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValueOnce(
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
      );
      const timeout = jest.spyOn(AbortSignal, "timeout");

      await handler.send(
        message,
        { photoFileId: "f-1" },
        recipient,
        setting,
        [],
      );

      expect(fetchSpy.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal);
      expect(timeout).toHaveBeenCalledWith(10_000);
      expect(safeFetch.mock.calls[0]![1].timeoutMs).toBe(10_000);
    });

    /** The URL is user-supplied: never a plain fetch, which would follow it anywhere. */
    it("POSTs to the webhook URL through the SSRF-safe fetch, https only", async () => {
      await handler.send(message, undefined, recipient, setting, []);

      expect(safeFetch).toHaveBeenCalledWith(
        "https://discord.com/api/webhooks/123/abc",
        expect.objectContaining({
          method: "POST",
          httpsOnly: true,
          headers: {
            "content-type": "application/json",
            "user-agent": expect.stringMatching(/^nexus-notifications/),
          },
        }),
      );
    });

    it('sends username "Nexus" in the payload', async () => {
      await handler.send(message, undefined, recipient, setting, []);

      expect(postedJson()["username"]).toBe("Nexus");
    });

    it("formats default content as bold title + body", async () => {
      await handler.send(message, undefined, recipient, setting, []);

      expect(postedJson()["content"]).toBe("**Alert**\nSomething happened");
    });

    it("uses override content when provided", async () => {
      await handler.send(
        message,
        { content: "Custom content" },
        recipient,
        setting,
        [],
      );

      expect(postedJson()["content"]).toBe("Custom content");
    });

    it("includes embeds when provided in override", async () => {
      const embeds = [{ title: "Embed title" }];

      await handler.send(message, { embeds }, recipient, setting, []);

      expect(postedJson()["embeds"]).toEqual(embeds);
    });

    it("omits embeds field when override has no embeds", async () => {
      await handler.send(message, undefined, recipient, setting, []);

      expect(postedJson()).not.toHaveProperty("embeds");
    });

    it("throws when the webhook returns a non-OK response", async () => {
      safeFetch.mockResolvedValue(webhookResponse(400, "Bad Request"));

      await expect(
        handler.send(message, undefined, recipient, setting, []),
      ).rejects.toThrow("Discord delivery failed: 400");
    });

    it("lets a refused webhook address fail the send", async () => {
      safeFetch.mockRejectedValue(
        new safeFetchModule.BlockedUrlError(
          "discord.com resolves to 10.0.0.1, not a public address",
        ),
      );

      await expect(
        handler.send(message, undefined, recipient, setting, []),
      ).rejects.toBeInstanceOf(safeFetchModule.BlockedUrlError);
    });

    it("throws when setting has no webhookUrl", async () => {
      const noUrlSetting = makeSetting(true, {});

      await expect(
        handler.send(message, undefined, recipient, noUrlSetting, []),
      ).rejects.toThrow("No Discord webhook URL configured for user");
    });
  });
});
