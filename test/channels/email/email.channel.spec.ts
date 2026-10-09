// The real module, not an esModuleInterop namespace copy, so jest.spyOn can replace readFileSync.
import fs = require("fs");
import { InternalServerErrorException } from "@nestjs/common";
import {
  DelegationTokenService,
  resolveAuthzOptions,
} from "@janikgeist/nexus-authz";
import { EmailChannelHandler } from "../../../src/channels/email/email.channel";
import type { ChannelHandler } from "../../../src/channels/channel.interface";
import type { UserChannelSetting } from "@prisma/client";

const HBS_TEMPLATE = "<html>{{title}} {{body}} {{username}}</html>";

const originalEnv = process.env;

function makeSetting(enabled: boolean): UserChannelSetting {
  return {
    id: "s-1",
    userId: "u-1",
    channel: "email",
    enabled,
    config: null,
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

function makeHandler(): EmailChannelHandler {
  jest.spyOn(fs, "readFileSync").mockReturnValue(HBS_TEMPLATE);
  return new EmailChannelHandler(TOKENS);
}

describe("EmailChannelHandler", () => {
  let handler: ChannelHandler;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      MAILGUN_API_KEY: "key-test",
      MAILGUN_DOMAIN: "mg.example.com",
      MAILGUN_FROM: "Nexus <noreply@mg.example.com>",
      UNSUBSCRIBE_SECRET: "test-secret",
    };
    handler = makeHandler();
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  describe("canSend", () => {
    it("returns true when setting is null (user has no row yet)", () => {
      expect(handler.canSend(null, [])).toBe(true);
    });

    it("returns true when setting.enabled is true", () => {
      expect(handler.canSend(makeSetting(true), [])).toBe(true);
    });

    it("returns false when setting.enabled is false", () => {
      expect(handler.canSend(makeSetting(false), [])).toBe(false);
    });
  });

  describe("send", () => {
    const recipient = {
      userId: "u-1",
      email: "user@example.com",
      username: "alice",
    };
    const message = { title: "Hello", body: "World" };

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

      await handler.send(message, { photoFileId: "f-1" }, recipient, null, []);

      const [url, init] = fetchSpy.mock.calls[0]! as Parameters<typeof fetch>;
      expect(String(url)).toMatch(/\/internal\/files\/f-1\/stream$/);
      expect(audienceOf(init)).toBe("nexus-files");
    });

    it("POSTs to the Mailgun messages endpoint", async () => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValue({ ok: true } as Response);

      await handler.send(message, undefined, recipient, null, []);

      expect(fetchSpy).toHaveBeenCalledWith(
        "https://api.mailgun.net/v3/mg.example.com/messages",
        expect.objectContaining({ method: "POST" }),
      );
    });

    it("uses message.title as subject when no override is provided", async () => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValue({ ok: true } as Response);

      await handler.send(message, undefined, recipient, null, []);

      const [, options] = fetchSpy.mock.calls[0]! as Parameters<typeof fetch>;
      const body = new URLSearchParams(options!.body as string);
      expect(body.get("subject")).toBe("Hello");
    });

    it("uses override subject when provided", async () => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValue({ ok: true } as Response);

      await handler.send(
        message,
        { subject: "Custom Subject" },
        recipient,
        null,
        [],
      );

      const [, options] = fetchSpy.mock.calls[0]! as Parameters<typeof fetch>;
      const body = new URLSearchParams(options!.body as string);
      expect(body.get("subject")).toBe("Custom Subject");
    });

    it("sends Basic auth with base64-encoded API key", async () => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValue({ ok: true } as Response);

      await handler.send(message, undefined, recipient, null, []);

      const [, options] = fetchSpy.mock.calls[0]! as Parameters<typeof fetch>;
      const expectedAuth = `Basic ${Buffer.from("api:key-test").toString("base64")}`;
      expect(
        (options!.headers as Record<string, string>)["Authorization"],
      ).toBe(expectedAuth);
    });

    it("sends to the recipient email address", async () => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValue({ ok: true } as Response);

      await handler.send(message, undefined, recipient, null, []);

      const [, options] = fetchSpy.mock.calls[0]! as Parameters<typeof fetch>;
      const body = new URLSearchParams(options!.body as string);
      expect(body.get("to")).toBe("user@example.com");
    });

    it("throws when Mailgun returns a non-OK status", async () => {
      jest.spyOn(global, "fetch").mockResolvedValue({
        ok: false,
        status: 401,
        text: () => Promise.resolve("Unauthorized"),
      } as Response);

      await expect(
        handler.send(message, undefined, recipient, null, []),
      ).rejects.toThrow("Mailgun delivery failed: 401");
    });

    it("throws InternalServerErrorException when MAILGUN_API_KEY is not set", async () => {
      delete process.env["MAILGUN_API_KEY"];

      await expect(
        handler.send(message, undefined, recipient, null, []),
      ).rejects.toThrow(InternalServerErrorException);
    });

    it("throws InternalServerErrorException when MAILGUN_DOMAIN is not set", async () => {
      delete process.env["MAILGUN_DOMAIN"];

      await expect(
        handler.send(message, undefined, recipient, null, []),
      ).rejects.toThrow(InternalServerErrorException);
    });

    it("uses override htmlBody instead of rendered template", async () => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValue({ ok: true } as Response);

      await handler.send(
        message,
        { htmlBody: "<b>Custom</b>" },
        recipient,
        null,
        [],
      );

      const [, options] = fetchSpy.mock.calls[0]! as Parameters<typeof fetch>;
      const body = new URLSearchParams(options!.body as string);
      expect(body.get("html")).toBe("<b>Custom</b>");
    });
  });
});
