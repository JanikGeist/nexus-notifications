import {
  NtfyChannelHandler,
  parseActions,
} from "../../../src/channels/ntfy/ntfy.channel";
import type { ChannelHandler } from "../../../src/channels/channel.interface";
import type { Prisma, UserChannelSetting } from "@prisma/client";

function makeSetting(
  enabled: boolean,
  config: Prisma.JsonValue | null = null,
): UserChannelSetting {
  return {
    id: "s-1",
    userId: "u-1",
    channel: "ntfy",
    enabled,
    config,
    updatedAt: new Date(),
  };
}

describe("NtfyChannelHandler", () => {
  let handler: ChannelHandler;

  beforeEach(() => {
    handler = new NtfyChannelHandler();
    jest.restoreAllMocks();
  });

  describe("canSend", () => {
    it("returns false when setting is null", () => {
      expect(handler.canSend(null, [])).toBe(false);
    });

    it("returns false when setting.enabled is false", () => {
      expect(
        handler.canSend(makeSetting(false, { topic: "nexus_alice" }), []),
      ).toBe(false);
    });

    it("returns false when enabled but topic is absent from config", () => {
      expect(handler.canSend(makeSetting(true, {}), [])).toBe(false);
    });

    it("returns false when enabled but config is null", () => {
      expect(handler.canSend(makeSetting(true, null), [])).toBe(false);
    });

    it("returns true when enabled and topic is set", () => {
      expect(
        handler.canSend(makeSetting(true, { topic: "nexus_alice" }), []),
      ).toBe(true);
    });
  });

  describe("send", () => {
    const setting = makeSetting(true, { topic: "nexus_alice" });
    const message = { title: "Alert", body: "Something happened" };
    const recipient = {
      userId: "u-1",
      email: "u@example.com",
      username: "alice",
    };

    it("POSTs JSON to the ntfy base URL with topic, title and message", async () => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValue({ ok: true } as Response);

      await handler.send(message, undefined, recipient, setting, []);

      const [url, options] = fetchSpy.mock.calls[0]! as Parameters<
        typeof fetch
      >;
      expect(url).toBe("http://ntfy");
      const init = options as RequestInit;
      expect(init.method).toBe("POST");
      expect((init.headers as Record<string, string>)["Content-Type"]).toBe(
        "application/json",
      );
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      expect(body).toMatchObject({
        topic: "nexus_alice",
        title: "Alert",
        message: "Something happened",
      });
    });

    it("gives up on a server that never answers after 10 s", async () => {
      const timeout = jest
        .spyOn(AbortSignal, "timeout")
        .mockImplementation(() =>
          AbortSignal.abort(new DOMException("timed out", "TimeoutError")),
        );
      // Stands in for a server that accepts the connection and never answers.
      jest.spyOn(global, "fetch").mockImplementation(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            const signal = init?.signal;
            if (signal?.aborted) reject(signal.reason);
            signal?.addEventListener("abort", () => reject(signal.reason));
          }),
      );

      await expect(
        handler.send(message, undefined, recipient, setting, []),
      ).rejects.toThrow("timed out");
      expect(timeout).toHaveBeenCalledWith(10_000);
    });

    it("maps override priority, tags and click into the JSON body", async () => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValue({ ok: true } as Response);

      await handler.send(
        message,
        {
          priority: 5,
          tags: ["droplet"],
          click: "https://nexusofconstructs.de/plants",
        },
        recipient,
        setting,
        [],
      );

      const [, options] = fetchSpy.mock.calls[0]! as Parameters<typeof fetch>;
      const body = JSON.parse(
        (options as RequestInit).body as string,
      ) as Record<string, unknown>;
      expect(body["priority"]).toBe(5);
      expect(body["tags"]).toEqual(["droplet"]);
      expect(body["click"]).toBe("https://nexusofconstructs.de/plants");
    });

    it("publishes valid action buttons", async () => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValue({ ok: true } as Response);
      const actions = [
        {
          action: "http",
          label: "Approve",
          url: "https://nexusofconstructs.de/api/mcp/approval-actions/a/approve",
          method: "POST",
          headers: { Authorization: "Bearer t" },
          clear: true,
        },
        {
          action: "view",
          label: "Show details",
          url: "https://nexusofconstructs.de/ai/approvals/a",
        },
      ];

      await handler.send(message, { actions }, recipient, setting, []);

      const [, options] = fetchSpy.mock.calls[0]! as Parameters<typeof fetch>;
      const body = JSON.parse(
        (options as RequestInit).body as string,
      ) as Record<string, unknown>;
      expect(body["actions"]).toEqual(actions);
    });

    it.each([
      [
        "more than three",
        Array(4).fill({ action: "view", label: "x", url: "https://a.test/" }),
      ],
      [
        "a plain http url",
        [{ action: "view", label: "x", url: "http://evil.test/" }],
      ],
      [
        "a broadcast action",
        [{ action: "broadcast", label: "x", url: "https://a.test/" }],
      ],
      [
        "a GET http action",
        [{ action: "http", label: "x", url: "https://a.test/", method: "GET" }],
      ],
      [
        "extra headers",
        [
          {
            action: "http",
            label: "x",
            url: "https://a.test/",
            method: "POST",
            headers: { Authorization: "Bearer t", Cookie: "c" },
          },
        ],
      ],
    ])("drops all actions for %s", async (_label, actions) => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValue({ ok: true } as Response);

      await handler.send(message, { actions }, recipient, setting, []);

      const [, options] = fetchSpy.mock.calls[0]! as Parameters<typeof fetch>;
      const body = JSON.parse(
        (options as RequestInit).body as string,
      ) as Record<string, unknown>;
      expect(body).not.toHaveProperty("actions");
    });

    it("allows http action urls on the dev stack (*.localhost)", () => {
      expect(
        parseActions([
          {
            action: "view",
            label: "x",
            url: "http://nexus.localhost/ai/approvals/a",
          },
        ]),
      ).toHaveLength(1);
    });

    it("omits priority/tags/click when no override is provided", async () => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValue({ ok: true } as Response);

      await handler.send(message, undefined, recipient, setting, []);

      const [, options] = fetchSpy.mock.calls[0]! as Parameters<typeof fetch>;
      const body = JSON.parse(
        (options as RequestInit).body as string,
      ) as Record<string, unknown>;
      expect(body).not.toHaveProperty("priority");
      expect(body).not.toHaveProperty("tags");
      expect(body).not.toHaveProperty("click");
    });

    it("throws when ntfy returns a non-OK response", async () => {
      jest.spyOn(global, "fetch").mockResolvedValue({
        ok: false,
        status: 403,
        text: () => Promise.resolve("Forbidden"),
      } as Response);

      await expect(
        handler.send(message, undefined, recipient, setting, []),
      ).rejects.toThrow("ntfy delivery failed: 403");
    });

    it("throws when setting has no topic", async () => {
      const noTopicSetting = makeSetting(true, {});

      await expect(
        handler.send(message, undefined, recipient, noTopicSetting, []),
      ).rejects.toThrow("No ntfy topic configured for user");
    });
  });
});
