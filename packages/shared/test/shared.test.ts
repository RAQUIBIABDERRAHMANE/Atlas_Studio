import { describe, expect, it } from 'vitest';
import {
  ROLE_PERMISSIONS, permissionsForRole, roleHasPermission, hasImplicitWebsiteAccess, isPlatformRole,
  redact, redactString, slugify, newId, versionSatisfies, AppError, toAppError,
} from '../src/index.js';

describe('RBAC matrix', () => {
  it('platform_owner has every permission', () => {
    expect(roleHasPermission('platform_owner', 'platform.manage')).toBe(true);
    expect(roleHasPermission('platform_owner', 'website.delete')).toBe(true);
    expect(roleHasPermission('platform_owner', 'website.publish')).toBe(true);
  });

  it('viewer cannot mutate websites or publish', () => {
    for (const perm of ['website.create', 'website.update', 'website.generate', 'website.deploy', 'website.publish', 'website.delete', 'users.manage', 'ports.manage'] as const) {
      expect(roleHasPermission('viewer', perm), perm).toBe(false);
    }
    expect(roleHasPermission('viewer', 'website.view')).toBe(true);
  });

  it('developer can generate/deploy but cannot publish, delete, or manage users/ports', () => {
    expect(roleHasPermission('developer', 'website.generate')).toBe(true);
    expect(roleHasPermission('developer', 'website.deploy')).toBe(true);
    expect(roleHasPermission('developer', 'website.publish')).toBe(false);
    expect(roleHasPermission('developer', 'website.delete')).toBe(false);
    expect(roleHasPermission('developer', 'users.manage')).toBe(false);
    expect(roleHasPermission('developer', 'ports.manage')).toBe(false);
  });

  it('website_admin cannot delete or publish; website_owner can', () => {
    expect(roleHasPermission('website_admin', 'website.delete')).toBe(false);
    expect(roleHasPermission('website_admin', 'website.publish')).toBe(false);
    expect(roleHasPermission('website_owner', 'website.delete')).toBe(true);
    expect(roleHasPermission('website_owner', 'website.publish')).toBe(true);
  });

  it('platform roles are implicit, site roles are not', () => {
    expect(hasImplicitWebsiteAccess('platform_admin')).toBe(true);
    expect(hasImplicitWebsiteAccess('website_owner')).toBe(false);
    expect(isPlatformRole('developer')).toBe(true);
    expect(isPlatformRole('viewer')).toBe(false);
  });

  it('every role has a defined permission list', () => {
    for (const [role, perms] of Object.entries(ROLE_PERMISSIONS)) {
      expect(Array.isArray(perms), role).toBe(true);
      expect(permissionsForRole(role as keyof typeof ROLE_PERMISSIONS)).toEqual(perms);
    }
  });
});

describe('secret redaction', () => {
  it('redacts sensitive keys in objects', () => {
    const out = redact({ databaseUrl: 'postgres://u:p@h/db', sessionSecret: 'abc', safe: 'ok', nested: { apiToken: 't', password_hash: 'x' } }) as Record<string, unknown>;
    expect(out.databaseUrl).toBe('[redacted]');
    expect(out.sessionSecret).toBe('[redacted]');
    expect(out.safe).toBe('ok');
    expect((out.nested as Record<string, unknown>).apiToken).toBe('[redacted]');
    expect((out.nested as Record<string, unknown>).password_hash).toBe('[redacted]');
  });

  it('redacts credentials in free text', () => {
    const s = 'connect postgres://site_user:supersecret@db:5432/site failed; Authorization: Bearer abcdef123456';
    const r = redactString(s);
    expect(r).not.toContain('supersecret');
    expect(r).not.toContain('abcdef123456');
    expect(r).toContain('[redacted]');
  });
});

describe('ids and slugs', () => {
  it('slugify produces url-safe slugs', () => {
    expect(slugify('Atlas Restaurant')).toBe('atlas-restaurant');
    expect(slugify('  Café & Bar  ')).toBe('cafe-bar');
    expect(slugify('---')).toBe('site');
  });
  it('newId is prefixed and unique', () => {
    const a = newId('website'); const b = newId('website');
    expect(a.startsWith('web_')).toBe(true);
    expect(a).not.toBe(b);
  });
});

describe('semver-lite ranges', () => {
  it('matches caret, tilde, exact and wildcard ranges', () => {
    expect(versionSatisfies('1.0.0', '^1.0.0')).toBe(true);
    expect(versionSatisfies('1.2.3', '^1.0.0')).toBe(true);
    expect(versionSatisfies('2.0.0', '^1.0.0')).toBe(false);
    expect(versionSatisfies('1.0.0', '1')).toBe(true);
    expect(versionSatisfies('1.1.0', '1.0.0')).toBe(false);
    expect(versionSatisfies('1.0.0', '*')).toBe(true);
  });
});

describe('errors', () => {
  it('normalizes unknown errors', () => {
    const e = toAppError(new Error('boom'));
    expect(e).toBeInstanceOf(AppError);
    expect(e.code).toBe('INTERNAL_ERROR');
    expect(toAppError(new AppError('NOT_FOUND', 'x', 404)).status).toBe(404);
  });
});
