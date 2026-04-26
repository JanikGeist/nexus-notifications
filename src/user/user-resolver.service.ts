import { Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import type { RecipientContext } from '../channels/channel.interface';

@Injectable()
export class UserResolverService {
  async resolveById(userId: string): Promise<RecipientContext> {
    const token = this.mintDelegationJwt();
    const baseUrl = process.env['NEXUS_USER_INTERNAL_URL'] ?? 'http://nexus-user-web:80';

    const res = await fetch(`${baseUrl}/internal/users/${encodeURIComponent(userId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });

    if (res.status === 404) throw new NotFoundException(`User "${userId}" not found`);
    if (!res.ok) throw new InternalServerErrorException('Failed to resolve user from nexus-user');

    const data = (await res.json()) as { id: string; email: string; username: string };
    return { userId: data.id, email: data.email, username: data.username };
  }

  async resolveByRole(role: string): Promise<RecipientContext[]> {
    const roles = await this.expandRoleWithAncestors(role);

    const token = this.mintDelegationJwt();
    const baseUrl = process.env['NEXUS_USER_INTERNAL_URL'] ?? 'http://nexus-user-web:80';

    const res = await fetch(
      `${baseUrl}/internal/users/by-role?roles=${roles.map(encodeURIComponent).join(',')}`,
      { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) },
    );

    if (!res.ok) {
      throw new InternalServerErrorException('Failed to resolve users by role from nexus-user');
    }

    const data = (await res.json()) as { id: string; email: string; username: string }[];
    return data.map((u) => ({ userId: u.id, email: u.email, username: u.username }));
  }

  private async expandRoleWithAncestors(role: string): Promise<string[]> {
    try {
      const hierarchy = await this.fetchRoleHierarchy();
      const ancestors = new Set<string>([role]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const [parent, children] of Object.entries(hierarchy)) {
          if ((children as string[]).some((c) => ancestors.has(c)) && !ancestors.has(parent)) {
            ancestors.add(parent);
            changed = true;
          }
        }
      }
      return [...ancestors];
    } catch {
      return [role];
    }
  }

  private async fetchRoleHierarchy(): Promise<Record<string, string[]>> {
    const token = this.mintDelegationJwt();
    const baseUrl = process.env['NEXUS_AUTH_INTERNAL_URL'] ?? 'http://nexus-auth-web:80';

    const res = await fetch(`${baseUrl}/internal/role-hierarchy`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) throw new Error(`Hierarchy fetch failed: ${res.status}`);
    return res.json() as Promise<Record<string, string[]>>;
  }

  async resolveByIds(userIds: string[]): Promise<RecipientContext[]> {
    return Promise.all(userIds.map((id) => this.resolveById(id)));
  }

  private mintDelegationJwt(): string {
    const secret = process.env['INTERNAL_JWT_SECRET'];
    const issuer = process.env['INTERNAL_JWT_ISSUER'] ?? 'http://auth.localhost';

    if (!secret) throw new InternalServerErrorException('INTERNAL_JWT_SECRET not configured');

    return jwt.sign({ caller: 'nexus-notifications' }, secret, {
      algorithm: 'HS256',
      issuer,
      expiresIn: 60,
    });
  }
}
