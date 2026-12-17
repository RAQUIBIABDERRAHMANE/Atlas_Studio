import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DbPool, PlatformConfig } from './types.js';
import { loadConfig } from './config.js';
import { getPlatformPool, withTransaction } from './pool.js';

const here = dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = join(here, '..', 'migrations');

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

/**
 * Apply SQL migrations in lexical order, tracking them in `schema_migrations`.
 * Uses a session advisory lock so concurrent API instances don't race.
 */
export async function migrate(pool: DbPool = getPlatformPool(), dir: string = MIGRATIONS_DIR): Promise<MigrationResult> {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const applied: string[] = [];
  const skipped: string[] = [];

  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await pool.query('SELECT pg_advisory_lock(918273645)');
  try {
    const done = new Set((await pool.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    for (const file of files) {
      if (done.has(file)) {
        skipped.push(file);
        continue;
      }
      const sql = readFileSync(join(dir, file), 'utf8');
      await withTransaction(pool, async (client) => {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      });
      applied.push(file);
    }
  } finally {
    await pool.query('SELECT pg_advisory_unlock(918273645)');
  }
  return { applied, skipped };
}

export async function migrationStatus(pool: DbPool = getPlatformPool()): Promise<{ name: string; applied: boolean }[]> {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  let done = new Set<string>();
  try {
    const rows = await pool.query<{ name: string }>('SELECT name FROM schema_migrations');
    done = new Set(rows.rows.map((r) => r.name));
  } catch {
    /* table absent */
  }
  return files.map((f) => ({ name: f, applied: done.has(f) }));
}

/** Drop all platform tables and re-run migrations (destructive, dev/test only). */
export async function resetSchema(pool: DbPool, cfg: PlatformConfig = loadConfig()): Promise<void> {
  if (cfg.nodeEnv === 'production' && process.env.WF_ALLOW_RESET !== 'true') {
    throw new Error('Refusing to reset schema in production');
  }
  await pool.query(`
    DROP TABLE IF EXISTS
      audit_events, template_installs, operation_events, operations, database_instances,
      domain_routes, previews, port_reservations, deployments, revisions, blueprint_versions,
      website_memberships, websites, api_tokens, sessions, users, settings, schema_migrations
    CASCADE`);
}
