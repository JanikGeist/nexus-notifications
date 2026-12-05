import { fakeServiceTokens } from "@nexusofconstructs/authz/testing";
import {
  RealtimePublisher,
  type BellNotification,
} from "../../src/live/realtime.publisher";

const NOTIFICATION: BellNotification = {
  id: "n-1",
  recipientId: "u-1",
  senderId: null,
  title: "Hello",
  body: "World",
  readAt: null,
  deletedAt: null,
  expiresAt: new Date("2026-12-31T00:00:00Z"),
  createdAt: new Date("2026-12-01T00:00:00Z"),
};

describe("RealtimePublisher", () => {
  let publisher: RealtimePublisher;
  let fetchFn: jest.Mock;

  beforeEach(() => {
    delete process.env["REALTIME_URL"];
    publisher = new RealtimePublisher(fakeServiceTokens());
    fetchFn = jest.fn().mockResolvedValue({ ok: true, status: 202 });
    publisher.fetchFn = fetchFn as unknown as typeof fetch;
  });

  function sent(): { url: string; body: Record<string, unknown> } {
    const [url, init] = fetchFn.mock.calls[0] as [URL, RequestInit];
    return {
      url: url.toString(),
      body: JSON.parse(init.body as string) as Record<string, unknown>,
    };
  }

  it("publishes a created notification to the recipient's own topic, without payload", async () => {
    await publisher.created({
      ...NOTIFICATION,
      payload: { email: { subject: "secret" } },
    } as BellNotification);

    const { url, body } = sent();
    expect(url).toBe("http://nexus-realtime:3000/internal/publish");
    expect(body["topic"]).toBe("notifications:u-1");
    expect(body["type"]).toBe("notification.created");
    expect(JSON.stringify(body)).not.toContain("secret");
    expect(
      (body["data"] as { notification: { id: string } }).notification.id,
    ).toBe("n-1");
  });

  it("publishes read and deleted with ids", async () => {
    const at = new Date("2026-12-02T00:00:00Z");
    await publisher.read("u-1", ["n-1"], at);
    await publisher.deleted("u-1", ["n-1", "n-2"]);

    const bodies = fetchFn.mock.calls.map(
      ([, init]) => JSON.parse((init as RequestInit).body as string) as never,
    ) as { type: string; data: unknown }[];
    expect(bodies[0]).toMatchObject({
      type: "notification.read",
      data: { ids: ["n-1"], readAt: at.toISOString() },
    });
    expect(bodies[1]).toMatchObject({
      type: "notification.deleted",
      data: { ids: ["n-1", "n-2"] },
    });
  });

  it("never throws when the hub refuses or is down", async () => {
    fetchFn.mockResolvedValueOnce({ ok: false, status: 403 });
    await expect(publisher.deleted("u-1", ["n-1"])).resolves.toBeUndefined();
    fetchFn.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    await expect(publisher.deleted("u-1", ["n-1"])).resolves.toBeUndefined();
  });
});
