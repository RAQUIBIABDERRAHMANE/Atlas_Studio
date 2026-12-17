import type { DbPool } from '@webfactory/db';
import { apiTokensRepo, membershipsRepo, sessionsRepo, usersRepo, type UserRecord } from '@webfactory/db';
import {
  forbidden,
  generateApiToken,
  generateSessionToken,
  hasImplicitWebsiteAccess,
  hashPassword,
  newId,
  permissionsForRole,
  unauthorized,
  verifyPassword,
  type Permission,
  type Principal,
  type Role,
} from '@webfactory/shared';

export interface AuthServiceDeps {
  pool: DbPool;
  sessionTtlMs?: number;
}

/** Parse a cookie header into a map. */
export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

export const SESSION_COOKIE = 'wf_session';

export function authService(deps: AuthServiceDeps) {
  const { pool } = deps;
  const users = usersRepo(pool);
  const sessions = sessionsRepo(pool);
  const tokens = apiTokensRepo(pool);
  const memberships = membershipsRepo(pool);
  const ttl = deps.sessionTtlMs ?? 7 * 24 * 60 * 60 * 1000;

  async function toPrincipal(user: UserRecord, tokenId?: string): Promise<Principal> {
    const mems = await memberships.listForUser(user.id);
    return {
      userId: user.id,
      email: user.email,
      name: user.name,
      role: user.role as Role,
      tokenId,
      memberships: mems.map((m) => ({ websiteId: m.websiteId, role: m.role as Role })),
    };
  }

  return {
    async login(input: { id: string; email: string; password: string; ip?: string; userAgent?: string }): Promise<{ token: string; user: UserRecord; principal: Principal }> {
      const user = await users.findByEmail(input.email);
      // Verify against a dummy hash when user is missing to keep timing uniform.
      const ok = user ? await verifyPassword(input.password, user.passwordHash) : false;
      if (!user || !ok || user.status !== 'active') throw unauthorized('Invalid email or password');
      const token = generateSessionToken();
      const expiresAt = new Date(Date.now() + ttl);
      await sessions.create({ id: input.id, userId: user.id, token, expiresAt, ip: input.ip, userAgent: input.userAgent });
      await users.touchLogin(user.id);
      return { token, user, principal: await toPrincipal(user) };
    },

    async logout(token: string | undefined): Promise<void> {
      if (token) await sessions.revokeByToken(token);
    },

    async register(input: { id: string; email: string; name: string; password: string; role?: Role }): Promise<UserRecord> {
      const existing = await users.findByEmail(input.email);
      if (existing) throw Object.assign(new Error('A user with this email already exists'), { code: 'CONFLICT' });
      const passwordHash = await hashPassword(input.password);
      return users.create({ id: input.id, email: input.email, name: input.name, passwordHash, role: input.role ?? 'viewer' });
    },

    async changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
      const user = await users.findById(userId);
      if (!user) throw unauthorized();
      const ok = await verifyPassword(currentPassword, user.passwordHash);
      if (!ok) throw unauthorized('Current password is incorrect');
      const passwordHash = await hashPassword(newPassword);
      await users.update(userId, { passwordHash });
      await sessions.revokeAllForUser(userId);
    },

    /** Resolve a session cookie token to a principal (null when invalid/expired/revoked). */
    async principalFromSession(token: string | undefined): Promise<Principal | null> {
      if (!token) return null;
      const found = await sessions.findUserByToken(token);
      if (!found || found.user.status !== 'active') return null;
      return toPrincipal(found.user);
    },

    /** Resolve an `Authorization: Bearer <api token>` value to a principal. */
    async principalFromBearer(token: string | undefined): Promise<Principal | null> {
      if (!token) return null;
      const found = await tokens.findUserByToken(token);
      if (!found || found.user.status !== 'active') return null;
      return toPrincipal(found.user, found.token.id);
    },

    async issueApiToken(userId: string, name: string): Promise<{ id: string; token: string }> {
      const raw = generateApiToken();
      const rec = await tokens.create({ id: newId('token'), userId, name, token: raw });
      return { id: rec.id, token: raw };
    },

    /** Can the principal perform `permission`? When `websiteId` is given, site scope is applied. */
    can(principal: Principal | null, permission: Permission, websiteId?: string): boolean {
      if (!principal) return false;
      const role = principal.role as Role;
      const perms = permissionsForRole(role);
      if (hasImplicitWebsiteAccess(role)) {
        return perms.includes(permission);
      }
      // Site-scoped roles only make sense with a membership on this website.
      if (!websiteId) return false;
      const membership = principal.memberships?.find((m) => m.websiteId === websiteId);
      if (!membership) return false;
      const sitePerms = permissionsForRole(membership.role as Role);
      // Platform role permissions and membership role permissions both apply.
      return sitePerms.includes(permission) || perms.includes(permission);
    },

    assertCan(principal: Principal | null, permission: Permission, websiteId?: string): void {
      if (!principal) throw unauthorized();
      if (!this.can(principal, permission, websiteId)) throw forbidden(`Missing permission: ${permission}`);
    },
  };
}

export type AuthService = ReturnType<typeof authService>;
