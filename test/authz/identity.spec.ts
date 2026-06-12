import { isAdmin, parseRolesHeader } from '../../src/authz/identity';

describe('parseRolesHeader', () => {
  it('returns [] for empty string', () => {
    expect(parseRolesHeader('')).toEqual([]);
  });

  it('returns [] for "[]"', () => {
    expect(parseRolesHeader('[]')).toEqual([]);
  });

  it('strips oauth2-proxy role: prefix from Keycloak realm roles', () => {
    expect(parseRolesHeader('role:ROLE_ADMIN,role:ROLE_USER,role:offline_access')).toEqual([
      'ROLE_ADMIN',
      'ROLE_USER',
    ]);
  });

  it('parses comma-separated roles', () => {
    expect(parseRolesHeader('ROLE_ADMIN,ROLE_USER')).toEqual(['ROLE_ADMIN', 'ROLE_USER']);
  });

  it('trims whitespace around comma-separated roles', () => {
    expect(parseRolesHeader('ROLE_ADMIN , ROLE_USER')).toEqual(['ROLE_ADMIN', 'ROLE_USER']);
  });

  it('filters out values without ROLE_ prefix', () => {
    expect(parseRolesHeader('ROLE_ADMIN,foo,bar')).toEqual(['ROLE_ADMIN']);
  });

  it('parses a valid JSON array', () => {
    expect(parseRolesHeader('["ROLE_ADMIN","ROLE_USER"]')).toEqual(['ROLE_ADMIN', 'ROLE_USER']);
  });

  it('parses bracket-wrapped space-delimited roles', () => {
    expect(parseRolesHeader('[ROLE_ADMIN ROLE_USER]')).toEqual(['ROLE_ADMIN', 'ROLE_USER']);
  });

  it('returns [] when only non-ROLE_ values present', () => {
    expect(parseRolesHeader('admin,user')).toEqual([]);
  });
});

describe('isAdmin', () => {
  const base = { userId: 'u1', email: '', username: '' };

  it('returns true when ROLE_ADMIN is in roles', () => {
    expect(isAdmin({ ...base, roles: ['ROLE_USER', 'ROLE_ADMIN'] })).toBe(true);
  });

  it('returns false when ROLE_ADMIN is absent', () => {
    expect(isAdmin({ ...base, roles: ['ROLE_USER'] })).toBe(false);
  });

  it('returns false for empty roles', () => {
    expect(isAdmin({ ...base, roles: [] })).toBe(false);
  });
});
