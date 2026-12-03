import { notificationIdFor } from "../../src/notifications/notification-id";

const MESSAGE = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

describe("notificationIdFor", () => {
  it("is a UUID v5 of the recipient in the message's namespace", () => {
    // RFC 9562, appendix A.4: v5 of "www.example.com" in the DNS namespace.
    expect(notificationIdFor(MESSAGE, "www.example.com")).toBe(
      "2ed6657d-e927-568b-95e1-2665a8aea6a2",
    );
  });

  it("is the same for the same message and recipient", () => {
    expect(notificationIdFor(MESSAGE, "u-1")).toBe(
      notificationIdFor(MESSAGE, "u-1"),
    );
  });

  it("differs per recipient and per message", () => {
    const other = "11111111-1111-4111-8111-111111111111";
    const ids = new Set([
      notificationIdFor(MESSAGE, "u-1"),
      notificationIdFor(MESSAGE, "u-2"),
      notificationIdFor(other, "u-1"),
    ]);
    expect(ids.size).toBe(3);
  });

  it("refuses a message id that isn't a UUID", () => {
    expect(() => notificationIdFor("not-a-uuid", "u-1")).toThrow("UUID");
  });
});
