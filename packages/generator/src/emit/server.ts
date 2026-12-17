import type { Blueprint, ResolvedPlan } from '@webfactory/shared';
import { MODULE_BY_NAME } from '@webfactory/registry-modules';
import type { WorkspaceWriter } from '../files.js';

/**
 * Emit the generated site's Fastify server runtime: entry, config, db, auth helpers,
 * migration runner and resource-driven CRUD plugin.
 */
export function emitServerRuntime(w: WorkspaceWriter, bp: Blueprint, plan: ResolvedPlan): void {
  const siteConfig = {
    name: bp.project.name,
    slug: bp.project.slug,
    url: '',
    contactEmail: '',
    authEnabled: bp.auth.enabled,
    selfRegistration: bp.auth.selfRegistration,
    firstUserIsAdmin: bp.auth.firstUserIsAdmin,
    admin: { enabled: bp.admin.enabled, path: bp.admin.path, title: bp.admin.title || 'Admin' },
    siteRoles: bp.auth.roles,
  };

  w.write(
    'server/config.ts',
    `export const siteConfig = ${JSON.stringify(siteConfig, null, 2)} as const;

export const runtimeConfig = {
  port: Number.parseInt(process.env.PORT ?? '3000', 10) || 3000,
  host: process.env.HOSTNAME ?? '0.0.0.0',
  databaseUrl: process.env.DATABASE_URL ?? '',
  sessionSecret: process.env.SESSION_SECRET ?? 'dev-insecure-session-secret',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  contactEmail: process.env.CONTACT_EMAIL ?? '',
  siteUrl: process.env.SITE_URL ?? '',
  selfRegistration: process.env.SELF_REGISTRATION !== 'false' && siteConfig.selfRegistration,
  firstUserIsAdmin: process.env.FIRST_USER_IS_ADMIN !== 'false' && siteConfig.firstUserIsAdmin,
  isProduction: process.env.NODE_ENV === 'production',
};
`,
  );

  w.write(
    'server/db.ts',
    `import pg from 'pg';
import { runtimeConfig } from './config.js';

// PostgreSQL DATE columns are calendar dates without a timezone — keep them as 'YYYY-MM-DD' strings
// instead of letting node-postgres convert them to a local-midnight Date (which shifts across timezones).
pg.types.setTypeParser(1082, (v: string) => v);

const { Pool } = pg;
let pool: InstanceType<typeof Pool> | null = null;

export function getPool() {
  if (!pool) {
    pool = new Pool({
      connectionString: runtimeConfig.databaseUrl,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      application_name: 'webfactory-site',
    });
    pool.on('error', (err) => console.error('[db] idle client error:', err.message));
  }
  return pool;
}

export async function query(text: string, params: unknown[] = []) {
  return getPool().query(text, params);
}

export async function withTransaction<T>(fn: (c: import('pg').PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const r = await fn(client);
    await client.query('COMMIT');
    return r;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  } finally {
    client.release();
  }
}

export async function closeDb() {
  if (pool) { await pool.end(); pool = null; }
}
`,
  );

  w.write(
    'server/auth.ts',
    `import { randomBytes, scrypt as scryptCb, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { query } from './db.js';
import { runtimeConfig } from './config.js';

const scrypt = promisify(scryptCb) as (password: string | Buffer, salt: string | Buffer, keylen: number, opts: object) => Promise<Buffer>;
const KEYLEN = 64;
const PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const SESSION_COOKIE = 'site_session';
export const EMAIL_RE = /^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/;

export function newId(prefix: string): string {
  return prefix + '_' + randomBytes(12).toString('hex');
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password.normalize('NFKC'), salt, KEYLEN, PARAMS);
  return 'scrypt$' + PARAMS.N + '$' + PARAMS.r + '$' + PARAMS.p + '$' + salt.toString('hex') + '$' + hash.toString('hex');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number.parseInt(parts[1], 10), r = Number.parseInt(parts[2], 10), p = Number.parseInt(parts[3], 10);
  const salt = Buffer.from(parts[4], 'hex');
  const expected = Buffer.from(parts[5], 'hex');
  if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p) || expected.length !== KEYLEN) return false;
  const actual = await scrypt(password.normalize('NFKC'), salt, KEYLEN, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function hashToken(token: string): string {
  return createHash('sha256').update(runtimeConfig.sessionSecret + ':' + token).digest('hex');
}

export interface SiteUser {
  id: string; email: string; name: string; role: string; created_at?: string;
}

export function publicUser(row: Record<string, unknown> | SiteUser): SiteUser {
  const r = row as Record<string, unknown>;
  return { id: r.id as string, email: r.email as string, name: (r.name as string) ?? '', role: r.role as string, created_at: r.created_at ? new Date(r.created_at as string | Date).toISOString() : undefined };
}

export function readCookie(req: FastifyRequest, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    if (part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return undefined; }
    }
  }
  return undefined;
}

export async function createSession(userId: string, reply: FastifyReply): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  const id = newId('ses');
  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await query('INSERT INTO site_sessions (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)', [id, userId, hashToken(token), expires]);
  reply.header('Set-Cookie', SESSION_COOKIE + '=' + encodeURIComponent(token) + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + 7 * 24 * 3600 + (runtimeConfig.cookieSecure ? '; Secure' : ''));
}

export async function clearSession(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = readCookie(req, SESSION_COOKIE);
  if (token) await query('UPDATE site_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [hashToken(token)]);
  reply.header('Set-Cookie', SESSION_COOKIE + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' + (runtimeConfig.cookieSecure ? '; Secure' : ''));
}

export async function getSessionUser(req: FastifyRequest): Promise<SiteUser | null> {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return null;
  try {
    const r = await query(
      'SELECT u.id, u.email, u.name, u.role, u.created_at FROM site_sessions s JOIN site_users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() LIMIT 1',
      [hashToken(token)],
    );
    return r.rows[0] ? publicUser(r.rows[0]) : null;
  } catch {
    return null;
  }
}

/** Returns the signed-in user or sends 401 and returns null. */
export async function requireUser(req: FastifyRequest, reply: FastifyReply): Promise<SiteUser | null> {
  const user = await getSessionUser(req);
  if (!user) { reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'Sign in required' } }); return null; }
  return user;
}

export function canAccessAdmin(user: SiteUser | null): boolean {
  return !!user && (user.role === 'admin' || user.role === 'editor');
}

/** Returns the user when they can access admin, otherwise sends 401/403 and returns null. */
export async function requireAdmin(req: FastifyRequest, reply: FastifyReply, write = false): Promise<SiteUser | null> {
  const user = await getSessionUser(req);
  if (!user) { reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'Sign in required' } }); return null; }
  if (!canAccessAdmin(user)) { reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Admin access required' } }); return null; }
  if (write && user.role !== 'admin') { reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Admin role required to modify data' } }); return null; }
  return user;
}
`,
  );

  // Migrations runner + CLI
  w.write(
    'server/migrations.ts',
    `import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { query } from './db.js';

const here = dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = join(here, 'migrations');

export async function ensureMigrationsTable(): Promise<void> {
  await query(\`CREATE TABLE IF NOT EXISTS _wf_migrations (
    id TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )\`);
}

export async function pendingMigrations(): Promise<string[]> {
  await ensureMigrationsTable();
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  const done = new Set((await query('SELECT id FROM _wf_migrations')).rows.map((r) => r.id as string));
  return files.filter((f) => !done.has(f));
}

export async function runMigrations(): Promise<{ applied: string[]; alreadyApplied: number }> {
  await ensureMigrationsTable();
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  const done = new Set((await query('SELECT id FROM _wf_migrations')).rows.map((r) => r.id as string));
  const applied: string[] = [];
  for (const f of files) {
    const id = f.replace(/\\.sql$/, '');
    if (done.has(id)) continue;
    const sql = readFileSync(join(MIGRATIONS_DIR, f), 'utf8');
    const client = await (await import('./db.js')).getPool().connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO _wf_migrations (id) VALUES ($1)', [id]);
      await client.query('COMMIT');
      applied.push(id);
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      throw e;
    } finally {
      client.release();
    }
  }
  return { applied, alreadyApplied: done.size };
}
`,
  );

  w.write(
    'server/migrate-cli.ts',
    `import { runMigrations } from './migrations.js';
import { closeDb } from './db.js';

runMigrations()
  .then((r) => { console.log(JSON.stringify({ migrated: r.applied.length, applied: r.applied })); return closeDb(); })
  .catch((e) => { console.error('Migration failed:', e.message); process.exit(1); });
`,
  );

  // Admin resources registry data file (static descriptors; used by CRUD + Next admin)
  const resources = buildResourceDescriptors(plan);
  w.write(
    'server/resources.ts',
    `import type { FastifyInstance } from 'fastify';
import { query, withTransaction } from './db.js';
import { requireAdmin, newId } from './auth.js';

export interface ResourceColumn { name: string; label: string; type: string; }
export interface ResourceField { name: string; label: string; type: string; required?: boolean; options?: string[]; reference?: string; placeholder?: string; }
export interface ResourceDescriptor {
  resource: string; alias?: string; label: string; labelSingular: string; table: string; module: string;
  columns: ResourceColumn[]; fields: ResourceField[]; searchFields: string[]; filterFields: Array<{ name: string; label: string; options?: string[] }>;
  defaultSort: { field: string; order: 'asc' | 'desc' };
  readPermission: string; writePermission: string;
  stats?: Array<{ key: string; label: string; kind: 'count' | 'countWhere' | 'sum'; field?: string; where?: Record<string, string> }>;
}

export const RESOURCES: ResourceDescriptor[] = ${JSON.stringify(resources, null, 2)};

const IDENT = /^[a-z_][a-z0-9_]*$/;
function col(name: string): string {
  if (!IDENT.test(name)) throw new Error('Invalid column identifier');
  return '"' + name + '"';
}

export function findResource(name: string): ResourceDescriptor | undefined {
  return RESOURCES.find((r) => r.resource === name || r.alias === name);
}

function coerceField(field: ResourceField, value: unknown): unknown {
  if (value === undefined || value === null || value === '') return null;
  if (field.type === 'number') { const n = Number(value); return Number.isFinite(n) ? n : null; }
  if (field.type === 'boolean') return value === true || value === 'true' || value === 'on' || value === '1';
  const s = String(value);
  if (field.type === 'date') { const m = /^\\d{4}-\\d{2}-\\d{2}/.exec(s); return m ? m[0] : null; }
  if (field.type === 'datetime') { const d = new Date(s); return Number.isNaN(d.getTime()) ? null : d.toISOString(); }
  return s;
}

type FieldResult = { value?: unknown; error?: string; empty?: boolean };
/** Validate + coerce one admin field value; returns a field-specific error message instead of a raw DB failure. */
function validateField(field: ResourceField, raw: unknown): FieldResult {
  if (raw === undefined || raw === null || raw === '') return { empty: true };
  if (field.type === 'number') {
    const n = Number(raw);
    if (!Number.isFinite(n)) return { error: field.label + ' must be a number' };
    if (!Number.isInteger(n)) return { error: field.label + ' must be a whole number (no decimals)' };
    return { value: n };
  }
  if (field.type === 'boolean') return { value: raw === true || raw === 'true' || raw === 'on' || raw === '1' };
  const str = String(raw);
  if (field.type === 'date') { const m = /^\d{4}-\d{2}-\d{2}/.exec(str); return m ? { value: m[0] } : { error: field.label + ' must be a valid date (YYYY-MM-DD)' }; }
  if (field.type === 'datetime') { const d = new Date(str); return Number.isNaN(d.getTime()) ? { error: field.label + ' must be a valid date/time' } : { value: d.toISOString() }; }
  if (field.type === 'select' && field.options && field.options.length > 0 && !field.options.includes(str)) return { error: field.label + ' must be one of: ' + field.options.join(', ') };
  return { value: str };
}

/** Map common PostgreSQL error codes to specific, safe user-facing messages. */
function dbErrorResponse(e: unknown, res: ResourceDescriptor, action: 'create' | 'update'): { status: number; message: string } {
  const code = (e as { code?: string }).code;
  if (code === '23505') return { status: 409, message: 'A ' + res.labelSingular.toLowerCase() + ' with these unique values already exists' };
  if (code === '23503') return { status: 422, message: 'A referenced record does not exist — pick an existing value from the dropdown' };
  if (code === '23502') return { status: 422, message: 'A required field is missing' };
  if (code === '23514') return { status: 422, message: 'A value is outside the allowed range (check numbers such as price or party size)' };
  if (code === '22P02' || code === '22003') return { status: 422, message: 'A numeric or date value is invalid' };
  return { status: 422, message: 'Could not ' + action + ' ' + res.labelSingular.toLowerCase() };
}

export async function statsFor(res: ResourceDescriptor): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const s of res.stats ?? []) {
    if (s.kind === 'count') { out[s.key] = Number((await query('SELECT count(*)::int AS c FROM ' + col(res.table))).rows[0].c); }
    else if (s.kind === 'countWhere' && s.where) {
      const keys = Object.keys(s.where);
      const wh = keys.map((k, idx) => col(k) + ' = $' + (idx + 1)).join(' AND ');
      out[s.key] = Number((await query('SELECT count(*)::int AS c FROM ' + col(res.table) + ' WHERE ' + wh, keys.map((k) => s.where![k]))).rows[0].c);
    } else if (s.kind === 'sum' && s.field) {
      out[s.key] = Number((await query('SELECT COALESCE(sum(' + col(s.field) + '), 0)::int AS c FROM ' + col(res.table))).rows[0].c);
    }
  }
  return out;
}

type Method = 'get' | 'post' | 'patch' | 'delete';
// Fastify registers an array of paths as separate routes at runtime; its types only expose a single string path.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function registerPaths(app: FastifyInstance, method: Method, paths: string[], handler: (req: any, reply: any) => Promise<unknown>): void {
  for (const p of paths) (app as unknown as Record<Method, (path: string, h: unknown) => void>)[method](p, handler);
}

export function registerResources(app: FastifyInstance): void {
  app.get('/api/admin/stats', async (req, reply) => {
    const user = await requireAdmin(req, reply);
    if (!user) return;
    const out: Record<string, Record<string, number>> = {};
    for (const res of RESOURCES) out[res.resource] = await statsFor(res);
    return { stats: out };
  });

  for (const res of RESOURCES) {
    const paths = ['/api/admin/' + res.resource, ...(res.alias ? ['/api/admin/' + res.alias] : [])];
    const idCol = 'id';

    registerPaths(app, 'get', paths, async (req, reply) => {
      const user = await requireAdmin(req, reply);
      if (!user) return;
      const q = req.query as Record<string, string | undefined>;
      const page = Math.max(1, Number.parseInt(q.page ?? '1', 10) || 1);
      const pageSize = Math.min(100, Math.max(1, Number.parseInt(q.pageSize ?? '10', 10) || 10));
      const sortField = RESOURCES.find((r) => r === res)!.columns.some((c) => c.name === q.sort) ? (q.sort as string) : res.defaultSort.field;
      const sortOrder = (q.order === 'asc' || q.order === 'desc') ? q.order : res.defaultSort.order;
      const where: string[] = [];
      const params: unknown[] = [];
      let i = 1;
      if (q.q && res.searchFields.length > 0) {
        const parts = res.searchFields.map((f) => col(f) + '::text ILIKE $' + i);
        params.push('%' + q.q.replace(/[%_]/g, '\\\\$&') + '%');
        where.push('(' + parts.join(' OR ') + ')');
        i++;
      }
      for (const f of res.filterFields) {
        const v = q['f_' + f.name];
        if (v !== undefined && v !== '') {
          const tf = res.fields.find((x) => x.name === f.name);
          where.push(col(f.name) + ' = $' + i++);
          params.push(tf ? coerceField(tf, v) : v);
        }
      }
      const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';
      const total = Number((await query('SELECT count(*)::int AS c FROM ' + col(res.table) + ' ' + whereSql, params)).rows[0].c);
      const rows = await query(
        'SELECT * FROM ' + col(res.table) + ' ' + whereSql + ' ORDER BY ' + col(sortField) + ' ' + (sortOrder === 'asc' ? 'ASC' : 'DESC') + ' NULLS LAST LIMIT $' + i++ + ' OFFSET $' + i++,
        [...params, pageSize, (page - 1) * pageSize],
      );
      return { items: rows.rows, total, page, pageSize };
    });

    registerPaths(app, 'get', paths.map((p) => p + '/stats'), async (req, reply) => {
      const user = await requireAdmin(req, reply);
      if (!user) return;
      return statsFor(res);
    });

    registerPaths(app, 'get', paths.map((p) => p + '/:id'), async (req, reply) => {
      const user = await requireAdmin(req, reply);
      if (!user) return;
      const { id } = req.params as { id: string };
      const r = await query('SELECT * FROM ' + col(res.table) + ' WHERE ' + col(idCol) + ' = $1', [id]);
      if (!r.rows[0]) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: res.labelSingular + ' not found' } });
      return { item: r.rows[0] };
    });

    registerPaths(app, 'post', paths, async (req, reply) => {
      const user = await requireAdmin(req, reply, true);
      if (!user) return;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const fields = res.fields.filter((f) => !(f.name === 'password'));
      const cols: string[] = [];
      const vals: unknown[] = [];
      const errors: Record<string, string> = {};
      for (const f of fields) {
        const r = validateField(f, body[f.name]);
        if (r.error) { errors[f.name] = r.error; continue; }
        if (r.empty) { if (f.required) errors[f.name] = f.label + ' is required'; continue; }
        cols.push(col(f.name)); vals.push(r.value);
      }
      if (Object.keys(errors).length) return reply.code(422).send({ error: { code: 'VALIDATION_ERROR', message: 'Please check the form', details: { fields: errors } } });
      cols.push(col(idCol)); vals.push(newId('rec'));
      const placeholders = vals.map((_, i) => '$' + (i + 1)).join(', ');
      try {
        const r = await query('INSERT INTO ' + col(res.table) + ' (' + cols.join(', ') + ') VALUES (' + placeholders + ') RETURNING *', vals);
        return reply.code(201).send({ item: r.rows[0] });
      } catch (e) {
        const mapped = dbErrorResponse(e, res, 'create');
        return reply.code(mapped.status).send({ error: { code: 'VALIDATION_ERROR', message: mapped.message } });
      }
    });

    registerPaths(app, 'patch', paths.map((p) => p + '/:id'), async (req, reply) => {
      const user = await requireAdmin(req, reply, true);
      if (!user) return;
      const { id } = req.params as { id: string };
      const body = (req.body ?? {}) as Record<string, unknown>;
      const sets: string[] = [];
      const vals: unknown[] = [];
      const errors: Record<string, string> = {};
      let i = 1;
      for (const f of res.fields) {
        if (!(f.name in body)) continue;
        const r = validateField(f, body[f.name]);
        if (r.error) { errors[f.name] = r.error; continue; }
        if (r.empty) { if (f.required) { errors[f.name] = f.label + ' is required'; continue; } sets.push(col(f.name) + ' = $' + i++); vals.push(null); continue; }
        sets.push(col(f.name) + ' = $' + i++); vals.push(r.value);
      }
      if (Object.keys(errors).length) return reply.code(422).send({ error: { code: 'VALIDATION_ERROR', message: 'Please check the form', details: { fields: errors } } });
      if (!sets.length) return reply.code(422).send({ error: { code: 'VALIDATION_ERROR', message: 'Nothing to update' } });
      vals.push(id);
      try {
        const r = await query('UPDATE ' + col(res.table) + ' SET ' + sets.join(', ') + ' WHERE ' + col(idCol) + ' = $' + i + ' RETURNING *', vals);
        if (!r.rows[0]) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: res.labelSingular + ' not found' } });
        return { item: r.rows[0] };
      } catch (e) {
        const mapped = dbErrorResponse(e, res, 'update');
        return reply.code(mapped.status).send({ error: { code: 'VALIDATION_ERROR', message: mapped.message } });
      }
    });

    registerPaths(app, 'delete', paths.map((p) => p + '/:id'), async (req, reply) => {
      const user = await requireAdmin(req, reply, true);
      if (!user) return;
      const { id } = req.params as { id: string };
      const r = await query('DELETE FROM ' + col(res.table) + ' WHERE ' + col(idCol) + ' = $1 RETURNING ' + col(idCol), [id]);
      if (!r.rows[0]) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: res.labelSingular + ' not found' } });
      return { ok: true };
    });
  }
}
`,
  );

  // Server entry
  const modulePlugins = plan.modules
    .filter((m) => m.name !== 'crud')
    .map((m) => `import { register as register_${m.name} } from './modules/${m.name}.js';`)
    .join('\n');
  const moduleCalls = plan.modules
    .filter((m) => m.name !== 'crud')
    .map((m) => `  register_${m.name}(app);`)
    .join('\n');

  w.write(
    'server/index.ts',
    `import Fastify from 'fastify';
import { runtimeConfig, siteConfig } from './config.js';
import { query, closeDb } from './db.js';
import { runMigrations } from './migrations.js';
import { registerResources } from './resources.js';
${modulePlugins}

// Prevent Next.js from starting a second server — it only handles rendering.
process.env.__NEXT_CUSTOM_SERVER = 'true';
const next = (await import('next')).default;
const nextApp = next({ dev: !runtimeConfig.isProduction, hostname: runtimeConfig.host, port: runtimeConfig.port });
const handle = nextApp.getRequestHandler();
await nextApp.prepare();

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' }, trustProxy: true, bodyLimit: 1024 * 1024 });

// Baseline security headers for API responses.
app.addHook('onSend', async (_req, reply, payload) => {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('X-Frame-Options', 'SAMEORIGIN');
  reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  return payload;
});

app.get('/api/health', async () => {
  try {
    await query('SELECT 1');
    return { status: 'ok', name: siteConfig.name, time: new Date().toISOString() };
  } catch {
    return { status: 'degraded', name: siteConfig.name };
  }
});

// Normalize empty JSON bodies and reject malformed payloads consistently.
app.setErrorHandler((err: { statusCode?: number; code?: string; message: string }, req, reply) => {
  const status = err.statusCode ?? 500;
  const code = err.code === 'FST_ERR_CTP_INVALID_JSON_BODY' ? 'VALIDATION_ERROR' : status >= 500 ? 'INTERNAL_ERROR' : 'VALIDATION_ERROR';
  if (status >= 500) req.log.error({ err: err.message }, 'request failed');
  reply.code(status >= 500 ? 500 : status).send({ error: { code, message: status >= 500 ? 'Internal server error' : err.message } });
});

// Register backend modules (routes + validation).
registerResources(app);
${moduleCalls}

// Let Next.js handle everything else (pages, static assets, /admin UI).
app.setNotFoundHandler((req, reply) => {
  if (req.url.startsWith('/api/')) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Endpoint not found' } });
  return handle(req.raw, reply.raw).then(() => { reply.hijack(); }).catch((e) => {
    req.log.error({ err: (e as Error).message }, 'next handler failed');
    if (!reply.sent) reply.code(500).type('text/html').send('<!doctype html><html><body><h1>500 — Something went wrong</h1><p><a href="/">Go home</a></p></body></html>');
  });
});

async function start() {
  if (!runtimeConfig.databaseUrl) {
    console.error('DATABASE_URL is not set');
    process.exit(1);
  }
  // Migrations are idempotent and run before accepting traffic.
  const m = await runMigrations();
  app.log.info({ applied: m.applied, alreadyApplied: m.alreadyApplied }, 'database migrations ready');
  await app.listen({ port: runtimeConfig.port, host: runtimeConfig.host });
  app.log.info('listening on http://' + runtimeConfig.host + ':' + runtimeConfig.port);
}

const shutdown = async () => {
  try { await app.close(); await closeDb(); } catch { /* ignore */ }
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

start().catch((e) => { console.error(e); process.exit(1); });
`,
  );
}

function buildResourceDescriptors(plan: ResolvedPlan) {
  return plan.modules
    .map((m) => MODULE_BY_NAME.get(m.name))
    .filter((m): m is NonNullable<typeof m> => !!m)
    .flatMap((m) => m.adminResources)
    .map((r) => ({
      resource: r.resource,
      alias: r.alias,
      label: r.label,
      labelSingular: r.labelSingular,
      table: r.table,
      module: r.module,
      columns: r.columns,
      fields: r.fields,
      searchFields: r.searchFields,
      filterFields: r.filterFields,
      defaultSort: r.defaultSort,
      readPermission: r.readPermission,
      writePermission: r.writePermission,
      stats: r.stats,
    }));
}
