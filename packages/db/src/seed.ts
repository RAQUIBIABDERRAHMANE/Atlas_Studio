import type { DbPool } from './types.js';
import { loadConfig } from './config.js';
import { getPlatformPool } from './pool.js';
import { migrate } from './migrate.js';
import { usersRepo } from './repos/users.js';
import { hashPassword, newId } from '@webfactory/shared';

/**
 * Idempotent seed: platform owner user (from env) + default settings.
 */
export async function seed(pool: DbPool = getPlatformPool()): Promise<{ ownerEmail: string; created: boolean }> {
  const cfg = loadConfig();
  await migrate(pool);
  const users = usersRepo(pool);
  const existing = await users.findByEmail(cfg.platformOwnerEmail);
  if (existing) {
    if (existing.role !== 'platform_owner') {
      await users.update(existing.id, { role: 'platform_owner' });
    }
    return { ownerEmail: cfg.platformOwnerEmail, created: false };
  }
  const passwordHash = await hashPassword(cfg.platformOwnerPassword);
  await users.create({ id: newId('user'), email: cfg.platformOwnerEmail, name: 'Platform Owner', passwordHash, role: 'platform_owner' });
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('ports.reserved', $1::jsonb) ON CONFLICT (key) DO NOTHING`,
    [JSON.stringify(cfg.portReserved)],
  );
  return { ownerEmail: cfg.platformOwnerEmail, created: true };
}
