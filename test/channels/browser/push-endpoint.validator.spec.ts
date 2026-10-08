import {
  PushEndpointValidator,
  type ResolveHost,
} from "../../../src/channels/browser/push-endpoint.validator";

// Fixed answers instead of DNS, so the tests never touch the network.
const DNS: Record<string, string[]> = {
  "fcm.googleapis.com": ["142.250.185.74", "2a00:1450:4001:82b::200a"],
  "updates.push.services.mozilla.com": ["34.107.221.82"],
  "rebind.example.com": ["93.184.216.34", "10.0.0.5"],
  "metadata.example.com": ["169.254.169.254"],
  "mapped.example.com": ["::ffff:127.0.0.1"],
  "redis.": ["172.18.0.9"],
};
const resolve: ResolveHost = async (host) => {
  const addresses = DNS[host];
  if (!addresses) throw new Error(`ENOTFOUND ${host}`);
  return addresses;
};

describe("PushEndpointValidator", () => {
  const validator = new PushEndpointValidator(resolve);

  it.each([
    "https://fcm.googleapis.com/fcm/send/abc123",
    "https://updates.push.services.mozilla.com/wpush/v2/gAAAA",
    "https://fcm.googleapis.com:443/fcm/send/abc123",
    "https://142.250.185.74/fcm/send/abc",
  ])("accepts the public endpoint %s", async (endpoint) => {
    await expect(validator.problem(endpoint)).resolves.toBeNull();
  });

  it.each([
    ["http://fcm.googleapis.com/fcm/send/x", "must use https"],
    ["https://user:pw@fcm.googleapis.com/x", "must not contain credentials"],
    ["https://fcm.googleapis.com:8443/x", "default https port"],
    ["https://redis:6379/", "default https port"],
    ["https://redis/", "must be a public host"],
    ["https://redis./", "must be a public host"],
    ["https://localhost/", "must be a public host"],
    ["https://app.localhost/", "must be a public host"],
    ["https://127.0.0.1/", "must be a public address"],
    ["https://10.1.2.3/", "must be a public address"],
    ["https://172.18.0.4/", "must be a public address"],
    ["https://192.168.1.10/", "must be a public address"],
    ["https://169.254.169.254/latest/meta-data/", "must be a public address"],
    ["https://100.101.102.103/", "must be a public address"],
    ["https://[::1]/", "must be a public address"],
    ["https://[fd00::1]/", "must be a public address"],
    ["https://[fe80::1]/", "must be a public address"],
    ["https://[::ffff:127.0.0.1]/", "must be a public address"],
    ["https://metadata.example.com/", "must be a public host"],
    ["https://mapped.example.com/", "must be a public host"],
    ["https://rebind.example.com/", "must be a public host"],
    ["https://nowhere.example.com/", "does not resolve"],
    ["not a url", "not a valid URL"],
  ])("refuses %s", async (endpoint, reason) => {
    await expect(validator.problem(endpoint)).resolves.toContain(reason);
  });
});
