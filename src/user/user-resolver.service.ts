import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from "@nestjs/common";
import { ServiceTokenClient } from "@nexusofconstructs/authz";
import type { RecipientContext } from "../channels/channel.interface";
import { mapWithLimit } from "../common/map-with-limit";

@Injectable()
export class UserResolverService {
  constructor(private readonly tokens: ServiceTokenClient) {}

  async resolveById(userId: string): Promise<RecipientContext> {
    const { authorization } = await this.tokens.authHeader("nexus-user");
    const baseUrl =
      process.env["NEXUS_USER_INTERNAL_URL"] ?? "http://nexus-user-web:80";

    const res = await fetch(
      `${baseUrl}/internal/users/${encodeURIComponent(userId)}`,
      {
        headers: { authorization },
        signal: AbortSignal.timeout(5000),
      },
    );

    if (res.status === 404)
      throw new NotFoundException(`User "${userId}" not found`);
    if (!res.ok)
      throw new InternalServerErrorException(
        "Failed to resolve user from nexus-user",
      );

    const data = (await res.json()) as {
      id: string;
      email: string;
      username: string;
    };
    return { userId: data.id, email: data.email, username: data.username };
  }

  /**
   * Every user holding the role, including through the role hierarchy
   * (nexus-user expands it, so ROLE_USER also reaches admins).
   */
  async resolveByRole(role: string): Promise<RecipientContext[]> {
    const { authorization } = await this.tokens.authHeader("nexus-user");
    const baseUrl =
      process.env["NEXUS_USER_INTERNAL_URL"] ?? "http://nexus-user-web:80";

    const res = await fetch(
      `${baseUrl}/internal/users/by-role?roles=${encodeURIComponent(role)}`,
      {
        headers: { authorization },
        signal: AbortSignal.timeout(5000),
      },
    );

    if (!res.ok) {
      throw new InternalServerErrorException(
        "Failed to resolve users by role from nexus-user",
      );
    }

    const data = (await res.json()) as {
      id: string;
      email: string;
      username: string;
    }[];
    return data.map((u) => ({
      userId: u.id,
      email: u.email,
      username: u.username,
    }));
  }

  /** Each user once, in the order given, with at most 5 lookups at a time. */
  async resolveByIds(userIds: string[]): Promise<RecipientContext[]> {
    const unique = [...new Set(userIds)];
    const resolved = new Map<string, RecipientContext>();
    await mapWithLimit(unique, 5, async (id) => {
      resolved.set(id, await this.resolveById(id));
    });
    return unique.map((id) => resolved.get(id) as RecipientContext);
  }
}
