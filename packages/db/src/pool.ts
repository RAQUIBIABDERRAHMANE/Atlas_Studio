import pg from 'pg';
import type { DbPool, PlatformConfig } from './types.js';
import { loadConfig } from './config.js';

const { Pool } = pg;

// Pools are cached so all packages share connections per connection string.
const pools = new Map<string, DbPool>();

export function createPool(connectionString: string, opts: { max?: number } = {}): DbPool {
  const cached = pools.get(connectionString);
  if (cached) return cached;
  const pool = new Pool({
    connectionString,
    max: opts.max ?? 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: 'openbot-webfactory',
  }) as unknown as DbPool;
  pool.on('error', (err) => {
    // Idle client errors must not crash the process.
    console.error('[db] idle client error:', err.message);
  });
  pools.set(connectionString, pool);
  return pool;
}

export function getPlatformPool(cfg: PlatformConfig = loadConfig()): DbPool {
  return createPool(cfg.databaseUrl);
}

/** Pool with provisioning rights (CREATEDB/CREATEROLE) used to manage per-site databases. */
export function getProvisionPool(cfg: PlatformConfig = loadConfig()): DbPool {
  return createPool(cfg.provisionDatabaseUrl, { max: 4 });
}

/** Run `fn` inside a transaction on a dedicated client; commits or rolls back. */
export async function withTransaction<T>(pool: DbPool, fn: (client: import('./types.js').PoolClientLike) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* ignore rollback failure */
    }
    throw e;
  } finally {
    client.release();
  }
}

export async function closeAllPools(): Promise<void> {
  const all = [...pools.values()];
  pools.clear();
  await Promise.allSettled(all.map((p) => p.end()));
}

export async function pingDb(pool: DbPool): Promise<boolean> {
  try {
    const r = await pool.query('SELECT 1 AS ok');
    return r.rows.length === 1;
  } catch {
    return false;
  }
}
