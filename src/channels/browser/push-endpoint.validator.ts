import { Inject, Injectable, Optional } from "@nestjs/common";
import { BlockList, isIP } from "node:net";
import { lookup } from "node:dns/promises";

/** Resolves a host name to every address it points to. */
export type ResolveHost = (hostname: string) => Promise<string[]>;

/**
 * The one refusal that may be temporary (DNS down): at send time it fails the
 * send instead of skipping the subscription, so an outage stays visible.
 */
export const UNRESOLVED_PUSH_HOST = "Push endpoint host does not resolve";

/** Injection token to replace DNS resolution (tests). */
export const RESOLVE_HOST = Symbol("RESOLVE_HOST");

const resolveWithDns: ResolveHost = async (hostname) =>
  (await lookup(hostname, { all: true, verbatim: true })).map((a) => a.address);

/**
 * Address ranges a push endpoint must never point to: anything that isn't the
 * public internet, so a user can't make this service send requests into
 * nexus-net or the VPS (TKT-122, OWASP API7:2023 SSRF). Two lists, because a
 * BlockList checks IPv4 addresses against IPv6 rules as IPv4-mapped too, so
 * the ::ffff:0:0/96 rule would refuse every IPv4 address.
 */
const NON_PUBLIC_V4 = new BlockList();
const NON_PUBLIC_V6 = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // RFC 1918
  ["100.64.0.0", 10], // CGNAT, also Tailscale
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, cloud metadata
  ["172.16.0.0", 12], // RFC 1918, Docker networks
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // TEST-NET-1
  ["192.168.0.0", 16], // RFC 1918
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // TEST-NET-2
  ["203.0.113.0", 24], // TEST-NET-3
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, broadcast
] as const) {
  NON_PUBLIC_V4.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 127], // unspecified and loopback
  ["::ffff:0:0", 96], // IPv4-mapped: would bypass the IPv4 rules
  ["64:ff9b::", 96], // NAT64
  ["100::", 64], // discard
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["ff00::", 8], // multicast
] as const) {
  NON_PUBLIC_V6.addSubnet(net, prefix, "ipv6");
}

function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  return family === 4
    ? !NON_PUBLIC_V4.check(address, "ipv4")
    : !NON_PUBLIC_V6.check(address, "ipv6");
}

/**
 * Checks Web Push endpoints before they are stored and again before each send.
 * Real push services (FCM, Mozilla, Apple, WNS) are public HTTPS hosts on 443.
 * The host is resolved at check time; pinning the address for the request
 * itself (DNS rebinding) comes with the shared SSRF-safe fetch (TKT-129).
 */
@Injectable()
export class PushEndpointValidator {
  private readonly resolve: ResolveHost;

  constructor(@Optional() @Inject(RESOLVE_HOST) resolve?: ResolveHost) {
    this.resolve = resolve ?? resolveWithDns;
  }

  /** Why the endpoint is refused, or `null` if it may be called. */
  async problem(endpoint: string): Promise<string | null> {
    let url: URL;
    try {
      url = new URL(endpoint);
    } catch {
      return "Push endpoint is not a valid URL";
    }
    if (url.protocol !== "https:") return "Push endpoint must use https";
    if (url.username || url.password) {
      return "Push endpoint must not contain credentials";
    }
    if (url.port !== "" && url.port !== "443") {
      return "Push endpoint must use the default https port";
    }

    const host = url.hostname.replace(/^\[(.*)\]$/, "$1");
    if (isIP(host)) {
      return isPublicAddress(host)
        ? null
        : "Push endpoint must be a public address";
    }
    // Single-label names are Docker service names or LAN hosts (redis, mysql).
    if (!host.includes(".") || host.endsWith(".localhost")) {
      return "Push endpoint must be a public host";
    }

    let addresses: string[];
    try {
      addresses = await this.resolve(host);
    } catch {
      return UNRESOLVED_PUSH_HOST;
    }
    if (addresses.length === 0 || !addresses.every(isPublicAddress)) {
      return "Push endpoint must be a public host";
    }
    return null;
  }
}
