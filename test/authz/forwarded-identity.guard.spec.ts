import type { ExecutionContext } from '@nestjs/common';
import { UnauthorizedException } from '@nestjs/common';
import { ForwardedIdentityGuard } from '../../src/authz/forwarded-identity.guard';
import type { Identity } from '../../src/authz/identity';

function makeContext(headers: Record<string, string>) {
  const req: Record<string, unknown> = { headers };
  return {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext & { req: typeof req };
}

describe('ForwardedIdentityGuard', () => {
  let guard: ForwardedIdentityGuard;

  beforeEach(() => {
    guard = new ForwardedIdentityGuard();
  });

  it('returns true and populates req.identity when all headers are present', () => {
    const ctx = makeContext({
      'x-auth-request-user': 'user-123',
      'x-auth-request-email': 'user@example.com',
      'x-auth-request-preferred-username': 'testuser',
      'x-auth-request-groups': 'ROLE_ADMIN,ROLE_USER',
    });

    const result = guard.canActivate(ctx);

    expect(result).toBe(true);
    const req = ctx.switchToHttp().getRequest<{ identity: Identity }>();
    expect(req.identity).toEqual({
      userId: 'user-123',
      email: 'user@example.com',
      username: 'testuser',
      roles: ['ROLE_ADMIN', 'ROLE_USER'],
    });
  });

  it('defaults email, username and roles to empty values when optional headers are absent', () => {
    const ctx = makeContext({ 'x-auth-request-user': 'user-123' });

    guard.canActivate(ctx);

    const req = ctx.switchToHttp().getRequest<{ identity: Identity }>();
    expect(req.identity).toEqual({ userId: 'user-123', email: '', username: '', roles: [] });
  });

  it('throws 401 when x-auth-request-user header is missing', () => {
    const ctx = makeContext({});
    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });

  it('throws 401 when x-auth-request-user is an empty string', () => {
    const ctx = makeContext({ 'x-auth-request-user': '' });
    expect(() => guard.canActivate(ctx)).toThrow(UnauthorizedException);
  });
});
