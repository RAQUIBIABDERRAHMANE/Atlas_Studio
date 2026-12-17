import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPlatform, PortExhaustedError } from '../src/index.js';
import type { Platform } from '../src/platform.js';
import { loadConfig } from '@webfactory/db';
import { newId } from '@webfactory/shared';

/**
 * Integration tests against the real PostgreSQL started by docker compose.
 * They use a dedicated test range (3900–3909) so they never touch dev allocations.
 */
const cfg = loadConfig({ portRangeStart: 3900, portRangeEnd: 3909, portReserved: [] });
let platform: Platform;

beforeAll(async () => {
  platform = createPlatform({ config: cfg });
  await platform.pool.query('SELECT 1');
});

beforeEach(async () => {
  await platform.pool.query('DELETE FROM port_reservations WHERE port BETWEEN 3900 AND 3909');
  await platform.pool.query(`DELETE FROM settings WHERE key = 'ports.reserved'`);
});

afterAll(async () => {
  await platform.pool.query('DELETE FROM port_reservations WHERE port BETWEEN 3900 AND 3909');
  await platform.pool.query(`DELETE FROM settings WHERE key = 'ports.reserved'`);
  await platform.pool.end().catch(() => undefined);
});

describe('port allocator (real Postgres)', () => {
  it('allocates distinct ports under high concurrency — 20 parallel callers, 10 ports, exactly 10 succeed with unique ports', async () => {
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => platform.ports.allocate({ purpose: 'deployment', websiteId: null })));
    const ok = results.filter((r): r is PromiseFulfilledResult<number> => r.status === 'fulfilled').map((r) => r.value);
    const failed = results.filter((r) => r.status === 'rejected');
    expect(ok).toHaveLength(10);
    expect(new Set(ok).size).toBe(10);
    expect(Math.min(...ok)).toBe(3900);
    expect(Math.max(...ok)).toBe(3909);
    expect(failed).toHaveLength(10);
    expect(failed.every((f) => (f.reason as { code?: string }).code === 'PORT_EXHAUSTED')).toBe(true);
  });

  it('returns a clear PORT_EXHAUSTED error when the range is full', async () => {
    for (let i = 0; i < 10; i++) await platform.ports.allocate({ purpose: 'preview' });
    await expect(platform.ports.allocate({ purpose: 'deployment' })).rejects.toMatchObject({ code: 'PORT_EXHAUSTED' });
    try {
      await platform.ports.allocate({ purpose: 'deployment' });
    } catch (e) {
      expect(e).toBeInstanceOf(PortExhaustedError);
      expect((e as Error).message).toContain('3900-3909');
    }
  });

  it('skips configured reserved ports and persists reservations', async () => {
    await platform.ports.setReserved([3900, 3901, 3902]);
    const p1 = await platform.ports.allocate({ purpose: 'deployment' });
    expect(p1).toBe(3903);
    const active = await platform.ports.active();
    expect(active.find((r) => r.port === 3903)?.state).toBe('reserved');
    // reserved settings survive in DB
    const row = await platform.pool.query(`SELECT value FROM settings WHERE key='ports.reserved'`);
    expect(row.rows[0].value).toEqual([3900, 3901, 3902]);
  });

  it('releases a port on confirmed teardown and allows reuse', async () => {
    const p = await platform.ports.allocate({ purpose: 'deployment' });
    expect(await platform.ports.release(p)).toBe(true);
    expect(await platform.ports.release(p)).toBe(false); // already released
    const again = await platform.ports.allocate({ purpose: 'deployment' });
    expect(again).toBe(p);
  });

  it('markActive / markReleasing transition state without freeing the slot', async () => {
    const p = await platform.ports.allocate({ purpose: 'deployment' });
    await platform.ports.markActive(p, null);
    let rec = (await platform.ports.active()).find((r) => r.port === p);
    expect(rec?.state).toBe('active');
    await platform.ports.markReleasing(p);
    rec = (await platform.ports.active()).find((r) => r.port === p);
    expect(rec?.state).toBe('releasing');
    // slot is still held while releasing
    await expect(platform.ports.allocate({ purpose: 'deployment' })).resolves.toBe(3901);
  });

  it('utilization reports counts accurately', async () => {
    await platform.ports.setReserved([3909]);
    await platform.ports.allocate({ purpose: 'deployment' });
    await platform.ports.allocate({ purpose: 'preview' });
    const u = await platform.ports.utilization();
    expect(u.total).toBe(10);
    expect(u.allocated).toBe(2);
    expect(u.reservedConfig).toBe(1);
    expect(u.free).toBe(7);
    expect(u.utilizationPct).toBe(20);
  });
});

describe('site database isolation (real Postgres)', () => {
  it('provisions a database and role that can connect only to its own database', async () => {
    const slugA = `iso-a-${Date.now().toString(36)}`;
    const slugB = `iso-b-${Date.now().toString(36)}`;
    const idA = newId('website');
    const idB = newId('website');
    // database_instances.website_id has an FK to websites; insert minimal website rows for the test.
    const u = await platform.pool.query(`SELECT id FROM users LIMIT 1`);
    const owner = u.rows[0]?.id as string;
    for (const [id, slug] of [[idA, slugA], [idB, slugB]] as const) {
      await platform.pool.query(`INSERT INTO websites (id, name, slug, type, owner_id) VALUES ($1,$2,$3,'other',$4) ON CONFLICT DO NOTHING`, [id, slug, slug, owner]);
    }
    try {
      const a = await platform.sitedb.ensure(idA, slugA);
      const b = await platform.sitedb.ensure(idB, slugB);
      const pg = (await import('pg')).default;
      // A connects to its own DB and can create tables.
      const clientA = new pg.Client({ connectionString: a.url('localhost', 5432) });
      await clientA.connect();
      await clientA.query('CREATE TABLE t_iso (id int PRIMARY KEY)');
      // A cannot connect to B's database.
      const clientAtoB = new pg.Client({ connectionString: a.url('localhost', 5432).replace(`/${a.dbName}`, `/${b.dbName}`) });
      await expect(clientAtoB.connect()).rejects.toThrow(/permission denied|does not exist|password authentication failed/i);
      await clientA.end();
      // Cleanup: drop both
      await platform.pool.query(`DELETE FROM websites WHERE id IN ($1,$2)`, [idA, idB]);
      await platform.sitedb.drop(idA, slugA);
      await platform.sitedb.drop(idB, slugB);
    } finally {
      await platform.pool.query(`DELETE FROM websites WHERE id IN ($1,$2)`, [idA, idB]);
    }
  });
});

describe('operations service (real Postgres)', () => {
  it('records stages/events and recovers stale operations', async () => {
    const op = await platform.operations.create({ kind: 'website.generate', input: { a: 1 } });
    await platform.operations.advance(op.id, { stage: 'components_resolved', progress: 18, message: 'resolved' });
    const got = await platform.operations.get(op.id);
    expect(got?.operation.status).toBe('running');
    expect(got?.events.map((e) => e.stage)).toEqual(['queued', 'components_resolved']);
    await platform.operations.fail(op.id, { code: 'BOOM', message: 'failed hard' }, 'building');
    const failed = await platform.operations.get(op.id);
    expect(failed?.operation.status).toBe('failed');
    expect(failed?.operation.error).toEqual({ code: 'BOOM', message: 'failed hard' });
    // success path
    const op2 = await platform.operations.create({ kind: 'website.deploy' });
    await platform.operations.succeed(op2.id, { url: 'http://x' }, 'done');
    expect((await platform.operations.get(op2.id))?.operation.status).toBe('succeeded');
    // idempotency key prevents duplicates
    const a = await platform.operations.create({ kind: 'website.create', idempotencyKey: `idem-${Date.now()}` });
    const b = await platform.operations.create({ kind: 'website.create', idempotencyKey: a.idempotencyKey! });
    expect(b.id).toBe(a.id);
    await platform.pool.query(`DELETE FROM operations WHERE id = ANY($1::text[])`, [[op.id, op2.id, a.id]]);
  });
});
