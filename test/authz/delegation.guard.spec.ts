import type { ExecutionContext } from '@nestjs/common';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { DelegationGuard } from '../../src/authz/delegation.guard';

const SECRET = 'test-secret-key';
const ISSUER = 'http://auth.localhost';

function makeContext(authHeader?: string) {
  const req = { headers: { authorization: authHeader } };
  return {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

function makeToken(caller: string, overrides: jwt.SignOptions = {}) {
  return jwt.sign({ caller }, SECRET, {
    algorithm: 'HS256',
    issuer: ISSUER,
    expiresIn: 60,
    ...overrides,
  });
}

describe('DelegationGuard', () => {
  let guard: DelegationGuard;
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      INTERNAL_JWT_SECRET: SECRET,
      INTERNAL_JWT_ISSUER: ISSUER,
      ALLOWED_CALLERS: '',
    };
    guard = new DelegationGuard();
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('throws 403 for a valid token when ALLOWED_CALLERS is not configured', () => {
    process.env['ALLOWED_CALLERS'] = '';
    const token = makeToken('nexus-svc-a');
    expect(() => guard.canActivate(makeContext(`Bearer ${token}`))).toThrow(ForbiddenException);
  });

  it('throws 401 when Authorization header is absent', () => {
    expect(() => guard.canActivate(makeContext(undefined))).toThrow(UnauthorizedException);
  });

  it('throws 401 when header does not start with "Bearer "', () => {
    expect(() => guard.canActivate(makeContext('Token abc123'))).toThrow(UnauthorizedException);
  });

  it('throws 401 for an expired token', () => {
    const token = makeToken('nexus-svc-a', { expiresIn: -100 }); // -100s exceeds the 30s clock tolerance
    expect(() => guard.canActivate(makeContext(`Bearer ${token}`))).toThrow(UnauthorizedException);
  });

  it('throws 401 for a token signed with the wrong secret', () => {
    const token = jwt.sign({ caller: 'nexus-svc-a' }, 'wrong-secret', {
      algorithm: 'HS256',
      issuer: ISSUER,
      expiresIn: 60,
    });
    expect(() => guard.canActivate(makeContext(`Bearer ${token}`))).toThrow(UnauthorizedException);
  });

  it('throws 401 for a token with the wrong issuer', () => {
    const token = makeToken('nexus-svc-a', { issuer: 'http://evil.com' });
    expect(() => guard.canActivate(makeContext(`Bearer ${token}`))).toThrow(UnauthorizedException);
  });

  it('throws 401 when INTERNAL_JWT_SECRET env var is not set', () => {
    delete process.env['INTERNAL_JWT_SECRET'];
    const token = makeToken('nexus-svc-a');
    expect(() => guard.canActivate(makeContext(`Bearer ${token}`))).toThrow(UnauthorizedException);
  });

  describe('with ALLOWED_CALLERS restriction', () => {
    beforeEach(() => {
      process.env['ALLOWED_CALLERS'] = 'nexus-svc-a,nexus-notifications';
    });

    it('allows a caller in the allowlist', () => {
      const token = makeToken('nexus-svc-a');
      expect(guard.canActivate(makeContext(`Bearer ${token}`))).toBe(true);
    });

    it('throws 403 for a caller not in the allowlist', () => {
      const token = makeToken('nexus-evil');
      expect(() => guard.canActivate(makeContext(`Bearer ${token}`))).toThrow(ForbiddenException);
    });

    it('trims whitespace around caller names in the env var', () => {
      process.env['ALLOWED_CALLERS'] = ' nexus-svc-a , nexus-notifications ';
      const token = makeToken('nexus-svc-a');
      expect(guard.canActivate(makeContext(`Bearer ${token}`))).toBe(true);
    });
  });
});
