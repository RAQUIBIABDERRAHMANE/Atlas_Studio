import type { DbPool, DbRow } from '../types.js';
import { withTransaction } from '../pool.js';
import { hashToken } from '@webfactory/shared';

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

export interface SessionRecord {
  id: string;
  userId: string;
  expiresAt: string;
  createdAt: string;
  revokedAt: string | null;
}

export interface ApiTokenRecord {
  id: string;
  userId: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
}

export interface MembershipRecord {
  websiteId: string;
  userId: string;
  role: string;
  createdAt: string;
}

const toIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : null);

const mapUser = (r: DbRow): UserRecord => ({
  id: r.id as string,
  email: r.email as string,
  name: r.name as string,
  passwordHash: r.password_hash as string,
  role: r.role as string,
  status: r.status as string,
  createdAt: toIso(r.created_at)!,
  updatedAt: toIso(r.updated_at)!,
  lastLoginAt: toIso(r.last_login_at),
});

export function usersRepo(pool: DbPool) {
  return {
    async findById(id: string): Promise<UserRecord | null> {
      const r = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
      return r.rows[0] ? mapUser(r.rows[0]) : null;
    },
    async findByEmail(email: string): Promise<UserRecord | null> {
      const r = await pool.query('SELECT * FROM users WHERE lower(email) = lower($1)', [email]);
      return r.rows[0] ? mapUser(r.rows[0]) : null;
    },
    async list(): Promise<UserRecord[]> {
      const r = await pool.query('SELECT * FROM users ORDER BY created_at ASC');
      return r.rows.map(mapUser);
    },
    async create(input: { id: string; email: string; name?: string; passwordHash: string; role: string }): Promise<UserRecord> {
      const r = await pool.query(
        `INSERT INTO users (id, email, name, password_hash, role) VALUES ($1, lower($2), $3, $4, $5) RETURNING *`,
        [input.id, input.email, input.name ?? '', input.passwordHash, input.role],
      );
      return mapUser(r.rows[0]!);
    },
    async update(id: string, patch: { name?: string; role?: string; status?: string; passwordHash?: string }): Promise<UserRecord | null> {
      const sets: string[] = [];
      const params: unknown[] = [];
      let i = 1;
      if (patch.name !== undefined) { sets.push(`name = $${i++}`); params.push(patch.name); }
      if (patch.role !== undefined) { sets.push(`role = $${i++}`); params.push(patch.role); }
      if (patch.status !== undefined) { sets.push(`status = $${i++}`); params.push(patch.status); }
      if (patch.passwordHash !== undefined) { sets.push(`password_hash = $${i++}`); params.push(patch.passwordHash); }
      if (sets.length === 0) return this.findById(id);
      sets.push(`updated_at = now()`);
      params.push(id);
      const r = await pool.query(`UPDATE users SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`, params);
      return r.rows[0] ? mapUser(r.rows[0]) : null;
    },
    async touchLogin(id: string): Promise<void> {
      await pool.query('UPDATE users SET last_login_at = now(), updated_at = now() WHERE id = $1', [id]);
    },
    async count(): Promise<number> {
      const r = await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM users');
      return Number(r.rows[0]?.c ?? 0);
    },
    async delete(id: string): Promise<boolean> {
      const r = await pool.query('DELETE FROM users WHERE id = $1', [id]);
      return (r.rowCount ?? 0) > 0;
    },
  };
}

export function sessionsRepo(pool: DbPool) {
  return {
    async create(input: { id: string; userId: string; token: string; expiresAt: Date; ip?: string; userAgent?: string }): Promise<SessionRecord> {
      const r = await pool.query(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at, ip, user_agent) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, user_id, expires_at, created_at, revoked_at`,
        [input.id, input.userId, hashToken(input.token), input.expiresAt, input.ip ?? null, input.userAgent ?? null],
      );
      const row = r.rows[0]!;
      return { id: row.id as string, userId: row.user_id as string, expiresAt: toIso(row.expires_at)!, createdAt: toIso(row.created_at)!, revokedAt: toIso(row.revoked_at) };
    },
    /** Returns the user for a valid, unexpired, unrevoked session token. */
    async findUserByToken(token: string): Promise<{ session: SessionRecord; user: UserRecord } | null> {
      const r = await pool.query(
        `SELECT s.id AS s_id, s.user_id, s.expires_at, s.created_at AS s_created_at, s.revoked_at, u.*
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
        [hashToken(token)],
      );
      if (!r.rows[0]) return null;
      const row = r.rows[0];
      await pool.query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [row.s_id]);
      return {
        session: { id: row.s_id as string, userId: row.user_id as string, expiresAt: toIso(row.expires_at)!, createdAt: toIso(row.s_created_at)!, revokedAt: null },
        user: mapUser(row),
      };
    },
    async revokeByToken(token: string): Promise<void> {
      await pool.query('UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [hashToken(token)]);
    },
    async revokeAllForUser(userId: string): Promise<void> {
      await pool.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
    },
    async cleanupExpired(): Promise<number> {
      const r = await pool.query(`DELETE FROM sessions WHERE expires_at < now() - interval '1 day' OR revoked_at < now() - interval '1 day'`);
      return r.rowCount ?? 0;
    },
  };
}

export function apiTokensRepo(pool: DbPool) {
  const map = (r: DbRow): ApiTokenRecord => ({
    id: r.id as string,
    userId: r.user_id as string,
    name: r.name as string,
    createdAt: toIso(r.created_at)!,
    lastUsedAt: toIso(r.last_used_at),
    expiresAt: toIso(r.expires_at),
    revokedAt: toIso(r.revoked_at),
  });
  return {
    async create(input: { id: string; userId: string; name: string; token: string; expiresAt?: Date | null }): Promise<ApiTokenRecord> {
      const r = await pool.query(
        `INSERT INTO api_tokens (id, user_id, name, token_hash, expires_at) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [input.id, input.userId, input.name, hashToken(input.token), input.expiresAt ?? null],
      );
      return map(r.rows[0]!);
    },
    async findUserByToken(token: string): Promise<{ token: ApiTokenRecord; user: UserRecord } | null> {
      const r = await pool.query(
        `SELECT t.id AS t_id, t.user_id, t.name AS t_name, t.created_at AS t_created_at, t.last_used_at, t.expires_at AS t_expires_at, t.revoked_at AS t_revoked_at, u.*
         FROM api_tokens t JOIN users u ON u.id = t.user_id
         WHERE t.token_hash = $1 AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > now())`,
        [hashToken(token)],
      );
      if (!r.rows[0]) return null;
      const row = r.rows[0];
      await pool.query('UPDATE api_tokens SET last_used_at = now() WHERE id = $1', [row.t_id]);
      return {
        token: {
          id: row.t_id as string,
          userId: row.user_id as string,
          name: row.t_name as string,
          createdAt: toIso(row.t_created_at)!,
          lastUsedAt: toIso(row.last_used_at),
          expiresAt: toIso(row.t_expires_at),
          revokedAt: toIso(row.t_revoked_at),
        },
        user: mapUser(row),
      };
    },
    async listForUser(userId: string): Promise<ApiTokenRecord[]> {
      const r = await pool.query('SELECT * FROM api_tokens WHERE user_id = $1 ORDER BY created_at DESC', [userId]);
      return r.rows.map(map);
    },
    async listAll(): Promise<ApiTokenRecord[]> {
      const r = await pool.query('SELECT * FROM api_tokens ORDER BY created_at DESC');
      return r.rows.map(map);
    },
    async revoke(id: string): Promise<boolean> {
      const r = await pool.query('UPDATE api_tokens SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [id]);
      return (r.rowCount ?? 0) > 0;
    },
  };
}

export function membershipsRepo(pool: DbPool) {
  const map = (r: DbRow): MembershipRecord => ({
    websiteId: r.website_id as string,
    userId: r.user_id as string,
    role: r.role as string,
    createdAt: toIso(r.created_at)!,
  });
  return {
    async listForWebsite(websiteId: string): Promise<Array<MembershipRecord & { email: string; name: string }>> {
      const r = await pool.query(
        `SELECT m.*, u.email, u.name FROM website_memberships m JOIN users u ON u.id = m.user_id WHERE m.website_id = $1 ORDER BY m.created_at`,
        [websiteId],
      );
      return r.rows.map((row) => ({ ...map(row), email: row.email as string, name: row.name as string }));
    },
    async listForUser(userId: string): Promise<MembershipRecord[]> {
      const r = await pool.query('SELECT * FROM website_memberships WHERE user_id = $1', [userId]);
      return r.rows.map(map);
    },
    async upsert(websiteId: string, userId: string, role: string): Promise<MembershipRecord> {
      const r = await pool.query(
        `INSERT INTO website_memberships (website_id, user_id, role) VALUES ($1, $2, $3)
         ON CONFLICT (website_id, user_id) DO UPDATE SET role = EXCLUDED.role RETURNING *`,
        [websiteId, userId, role],
      );
      return map(r.rows[0]!);
    },
    async remove(websiteId: string, userId: string): Promise<boolean> {
      const r = await pool.query('DELETE FROM website_memberships WHERE website_id = $1 AND user_id = $2', [websiteId, userId]);
      return (r.rowCount ?? 0) > 0;
    },
    async find(websiteId: string, userId: string): Promise<MembershipRecord | null> {
      const r = await pool.query('SELECT * FROM website_memberships WHERE website_id = $1 AND user_id = $2', [websiteId, userId]);
      return r.rows[0] ? map(r.rows[0]) : null;
    },
  };
}
