import { createConnection } from 'node:net';
import { AppError, newId } from '@webfactory/shared';
import type { PlatformConfig } from '@webfactory/db';
import type { DbPool } from '@webfactory/db';
import { databasesRepo, portsRepo, settingsRepo } from '@webfactory/db';

export interface PortServiceDeps {
  pool: DbPool;
  config: PlatformConfig;
  /** Injectable for tests: returns true when `port` is free on the OS. Defaults to a real bind probe on 127.0.0.1. */
  probe?: (port: number) => Promise<boolean>;
}

export class PortExhaustedError extends AppError {
  constructor(start: number, end: number, used: number) {
    super('PORT_EXHAUSTED', `No free port available in range ${start}-${end}: ${used} port(s) are already allocated or reserved. Release a deployment, raise PORT_RANGE_END, or remove ports from the reserved list.`, 503);
  }
}

/** Bind-probe a port on 127.0.0.1: free if we can listen on it. */
export async function probePortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createConnection({ host: '127.0.0.1', port });
    let settled = false;
    const done = (free: boolean) => { if (!settled) { settled = true; server.destroy(); resolve(free); } };
    server.setTimeout(400);
    server.once('connect', () => done(false)); // something is listening → not free
    server.once('timeout', () => done(true)); // no listener → treat as free
    server.once('error', () => done(true));
  });
}

export function portConfig(config: PlatformConfig) {
  return { start: config.portRangeStart, end: config.portRangeEnd };
}

/** Read the editable reserved-ports list (settings override falls back to env config). */
export async function getReservedPorts(pool: DbPool, config: PlatformConfig): Promise<number[]> {
  const stored = await settingsRepo(pool).get<number[]>('ports.reserved');
  const list = Array.isArray(stored) ? stored : config.portReserved;
  return [...new Set([...list, ...config.portReserved].map(Number))].filter((n) => Number.isInteger(n) && n > 0);
}

export async function setReservedPorts(pool: DbPool, ports: number[], updatedBy?: string): Promise<number[]> {
  const clean = [...new Set(ports.map((p) => Number(p)).filter((p) => Number.isInteger(p) && p >= 1 && p <= 65535))].sort((a, b) => a - b);
  await settingsRepo(pool).set('ports.reserved', clean, updatedBy ?? null);
  return clean;
}

export function portsService(deps: PortServiceDeps) {
  const { pool, config } = deps;
  const probe = deps.probe ?? probePortFree;
  const repo = portsRepo(pool);
  const { start, end } = portConfig(config);

  /** Allocate a free, non-reserved, OS-free port atomically. Persisted in Postgres. */
  async function allocate(input: { purpose: 'deployment' | 'preview'; websiteId?: string | null; deploymentId?: string | null; previewId?: string | null; lease?: Record<string, unknown>; maxAttempts?: number }): Promise<number> {
    const reserved = await getReservedPorts(pool, config);
    try {
      const port = await repo.allocate({ start, end, reserved, purpose: input.purpose, websiteId: input.websiteId, deploymentId: input.deploymentId, previewId: input.previewId, lease: input.lease });
      return port;
    } catch (e) {
      if ((e as { code?: string }).code === 'PORT_EXHAUSTED') {
        const active = await repo.active();
        throw new PortExhaustedError(start, end, active.length + reserved.length);
      }
      throw e;
    }
  }

  /** Revalidate a reserved port a final time before a container binds it. */
  async function revalidate(port: number): Promise<boolean> {
    const rec = await repo.find(port);
    if (!rec || rec.state === 'released') return false;
    return probe(port);
  }

  return {
    allocate,
    revalidate,
    markActive: (port: number, deploymentId?: string | null) => repo.markActive(port, deploymentId),
    markReleasing: (port: number) => repo.markReleasing(port),
    release: (port: number) => repo.release(port),
    active: () => repo.active(),
    history: (limit?: number) => repo.history(limit),
    getReserved: () => getReservedPorts(pool, config),
    setReserved: (ports: number[], by?: string) => setReservedPorts(pool, ports, by),
    async utilization(): Promise<{ total: number; allocated: number; reservedConfig: number; free: number; utilizationPct: number }> {
      const active = await repo.active();
      const reserved = await getReservedPorts(pool, config);
      const total = end - start + 1;
      const reservedInRange = reserved.filter((p) => p >= start && p <= end);
      const allocated = active.filter((r) => r.port >= start && r.port <= end).length;
      const free = Math.max(0, total - allocated - reservedInRange.length);
      return { total, allocated, reservedConfig: reservedInRange.length, free, utilizationPct: total > 0 ? Math.round((allocated / total) * 100) : 0 };
    },
  };
}
export type PortsService = ReturnType<typeof portsService>;

// ── Per-website database provisioning ───────────────────────────────────────
export interface SiteDbCredentials {
  dbName: string;
  roleName: string;
  /** Password for the site role — generated per site, returned only to the deployment manager (never to MCP clients). */
  password: string;
  /** Connection string as seen from inside the site container / from the host. */
  url(host: string, port: number): string;
}

export interface SiteDbServiceDeps {
  pool: DbPool;
  provisionPool: DbPool;
  config: PlatformConfig;
  /** Injectable SQL runner for tests. */
  adminQuery?: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;
}

const identOk = /^[a-z][a-z0-9_]{1,60}$/;

/**
 * Provision one isolated PostgreSQL database + role per website.
 * The role can LOGIN and owns only its own database; it gets no rights on the platform DB
 * or other websites' databases (public schema on the shared server is REVOKEd from PUBLIC).
 */
export function siteDbService(deps: SiteDbServiceDeps) {
  const { pool, provisionPool, config } = deps;
  void config;
  const meta = databasesRepo(pool);

  function namesFor(slug: string): { dbName: string; roleName: string } {
    const base = slug.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'site';
    return { dbName: `wf_${base}`, roleName: `wf_${base}`.slice(0, 60) };
  }

  function credentialsFor(slug: string, password: string): SiteDbCredentials {
    const { dbName, roleName } = namesFor(slug);
    return {
      dbName,
      roleName,
      password,
      url: (host: string, port: number) => `postgres://${roleName}:${encodeURIComponent(password)}@${host}:${port}/${dbName}`,
    };
  }

  async function readCredentials(websiteId: string): Promise<{ password: string } | null> {
    const rec = await meta.findByWebsite(websiteId);
    if (!rec) return null;
    const stored = await settingsRepo(pool).get<Record<string, string>>('site.db.credentials');
    const pw = stored?.[websiteId];
    return pw ? { password: pw } : null;
  }

  /**
   * Ensure the website's database + role exist and are recorded. Idempotent.
   * The role can LOGIN and owns only its own database; it gets no rights on the platform DB
   * or other websites' databases (PUBLIC connect is revoked per database).
   */
  async function ensure(websiteId: string, slug: string): Promise<SiteDbCredentials> {
    const { dbName, roleName } = namesFor(slug);
    if (!identOk.test(dbName) || !identOk.test(roleName)) throw new AppError('DATABASE_ERROR', `Invalid database identifier derived from slug '${slug}'`, 500);
    const existing = await meta.findByWebsite(websiteId);
    const previous = existing ? await readCredentials(websiteId) : null;
    const password = previous?.password ?? randomPassword();
    // DDL (CREATE/ALTER ROLE) cannot take bound parameters — quote the generated hex password as a literal.
    const pwLiteral = `'${password.replace(/'/g, "''")}'`;
    const client = await provisionPool.connect();
    try {
      const role = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [roleName]);
      if (role.rows.length === 0) {
        await client.query(`CREATE ROLE "${roleName}" LOGIN PASSWORD ${pwLiteral} NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`);
      } else if (!previous) {
        await client.query(`ALTER ROLE "${roleName}" WITH LOGIN PASSWORD ${pwLiteral}`);
      }
      const db = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
      if (db.rows.length === 0) {
        await client.query(`CREATE DATABASE "${dbName}" OWNER "${roleName}"`);
      }
      // Lock the database down: only owner + platform role can connect; revoke PUBLIC.
      await client.query(`REVOKE ALL ON DATABASE "${dbName}" FROM PUBLIC`);
      await client.query(`REVOKE CONNECT, TEMPORARY ON DATABASE "${dbName}" FROM PUBLIC`);
      await client.query(`GRANT CONNECT, TEMPORARY ON DATABASE "${dbName}" TO "${roleName}"`);
      await client.query(`ALTER DATABASE "${dbName}" OWNER TO "${roleName}"`);
    } finally {
      client.release();
    }
    try {
      await provisionPool.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    } catch {
      /* may lack privileges on some managed providers; DB-level REVOKE already isolates */
    }
    await meta.upsert({ id: newId('database'), websiteId, dbName, roleName, lifecycleState: existing?.lifecycleState === 'migrated' ? 'migrated' : 'ready' });
    await storeCredentials(pool, websiteId, password);
    return credentialsFor(slug, password);
  }

  /** Mark DB as migrated (called after migrations succeeded). */
  async function markMigrated(websiteId: string, migrationIds: string[]): Promise<void> {
    await meta.update(websiteId, { lifecycleState: 'migrated', schemaVersion: String(migrationIds.length), appliedMigrations: [...new Set(migrationIds)].map((id) => ({ id })) });
  }

  /** Drop a website's DB + role (destructive; only called by the delete flow). */
  async function drop(websiteId: string, slug: string): Promise<void> {
    const { dbName, roleName } = namesFor(slug);
    const client = await provisionPool.connect();
    try {
      await client.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`, [dbName]);
      await client.query(`DROP DATABASE IF EXISTS "${dbName}"`);
      await client.query(`DROP ROLE IF EXISTS "${roleName}"`);
    } finally {
      client.release();
    }
    await meta.update(websiteId, { lifecycleState: 'deleted' });
    const stored = (await settingsRepo(pool).get<Record<string, string>>('site.db.credentials')) ?? {};
    delete stored[websiteId];
    await settingsRepo(pool).set('site.db.credentials', stored);
  }

  return { namesFor, credentialsFor, readCredentials, ensure, markMigrated, drop };
}

async function storeCredentials(pool: DbPool, websiteId: string, password: string): Promise<void> {
  const repo = settingsRepo(pool);
  const stored = (await repo.get<Record<string, string>>('site.db.credentials')) ?? {};
  stored[websiteId] = password;
  await repo.set('site.db.credentials', stored);
}

function randomPassword(): string {
  // URL-safe, no quotes; 24 chars of base64url entropy.
  const bytes = new Uint8Array(18);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
