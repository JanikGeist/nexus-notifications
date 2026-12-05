import { Inject, Injectable, Optional } from "@nestjs/common";
import { isIP } from "node:net";
import { lookup } from "node:dns/promises";
import { isPublicAddress } from "@nexusofconstructs/http/safe-fetch";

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
 * Checks Web Push endpoints before they are stored and again before each send,
 * so a user can't make this service send requests into the Docker networks or
 * the VPS (OWASP API7:2023 SSRF). Real push services (FCM, Mozilla, Apple, WNS)
 * are public HTTPS hosts on 443. The request itself goes through the safe agent
 * of `@nexusofconstructs/http/safe-fetch`, which dials only the address it
 * checked, so a host that rebinds to a private address after this check is
 * still never contacted.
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
