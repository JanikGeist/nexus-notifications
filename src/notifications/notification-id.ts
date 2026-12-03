import { createHash } from "node:crypto";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The id of the notification a queued send creates for one recipient: a
 * UUID v5 (RFC 9562) of the recipient in the message id's namespace. A
 * redelivered message derives the same ids, so a recipient already stored by
 * an earlier attempt is recognised instead of notified twice.
 */
export function notificationIdFor(
  messageId: string,
  recipientId: string,
): string {
  if (!UUID.test(messageId)) {
    throw new Error(`message id ${messageId} is not a UUID`);
  }
  const namespace = Buffer.from(messageId.replace(/-/g, ""), "hex");
  const hash = createHash("sha1")
    .update(namespace)
    .update(recipientId, "utf8")
    .digest();
  const bytes = hash.subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // RFC 9562 variant
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
