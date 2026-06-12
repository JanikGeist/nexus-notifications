import type { ExecutionContext } from '@nestjs/common';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { AdminGuard } from '../../src/authz/admin.guard';
import { ForwardedIdentityGuard } from '../../src/authz/forwarded-identity.guard';

function makeContext(headers: Record<string, string>) {
  const req: Record<string, unknown> = { headers };
  return {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

describe('AdminGuard', () => {
  let guard: AdminGuard;

  beforeEach(() => {
    guard = new AdminGuard(new ForwardedIdentityGuard());
  });

  it('returns true when the user has ROLE_ADMIN', () => {
    const ctx = makeContext({
      'x-auth-request-user': 'admin-1',
      'x-auth-request-groups': 'ROLE_ADMIN,ROLE_USER',
    });
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('throws 403 when user is authenticated but lacks ROLE_ADMIN', () => {
    const ctx = makeContext({
      'x-auth-request-user': 'user-1',
      'x-auth-request-groups': 'ROLE_USER',
    });
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
  });

  it('throws 401 when identity headers are missing entirely', () => {
    const ctx = makeContext({});
    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });
});
