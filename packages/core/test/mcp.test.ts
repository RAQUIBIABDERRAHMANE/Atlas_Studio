import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPlatform } from '../src/platform.js';
import { buildMcpServer } from '../../../apps/mcp-server/src/server.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { usersRepo, membershipsRepo } from '@webfactory/db';
import { loadConfig } from '@webfactory/db';
import type { Principal } from '@webfactory/shared';

const cfg = loadConfig({ portRangeStart: 3950, portRangeEnd: 3960, portReserved: [] });

describe('MCP server — tool contract (real Postgres)', () => {
  let platform: ReturnType<typeof createPlatform>;
  let client: Client;
  let server: Awaited<ReturnType<typeof buildMcpServer>>;
  let owner: Principal;
  let viewer: Principal;

  async function call(name: string, args: Record<string, unknown> = {}) {
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content as Array<{ text: string }>)[0]!.text;
    return { isError: !!r.isError, data: JSON.parse(text) };
  }

  beforeAll(async () => {
    platform = createPlatform({ config: cfg });
    await platform.pool.query('SELECT 1');
    const ownerUser = await usersRepo(platform.pool).findByEmail(cfg.platformOwnerEmail);
    owner = { userId: ownerUser!.id, email: ownerUser!.email, name: ownerUser!.name, role: 'platform_owner', memberships: [] };
    // A viewer account for the RBAC checks
    let v = await usersRepo(platform.pool).findByEmail('mcp-viewer@test.local');
    if (!v) v = await platform.users.create({ id: `usr_testviewer_${Date.now()}`, email: 'mcp-viewer@test.local', name: 'Viewer', passwordHash: 'scrypt$16384$8$1$00$00', role: 'viewer' });
    viewer = { userId: v.id, email: v.email, name: v.name, role: 'viewer', memberships: [] };

    const build = (principal: Principal) => buildMcpServer({ platform, auth: { resolvePrincipal: async () => principal } });
    server = build(owner);
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(ct);
  });

  afterAll(async () => {
    await client?.close().catch(() => undefined);
    await server?.close().catch(() => undefined);
    await platform?.pool.end().catch(() => undefined);
  });

  it('exposes the full PRD tool catalog with JSON-schema inputs', async () => {
    const tools = await client.listTools();
    const names = tools.tools.map((t) => t.name);
    for (const required of ['website_create', 'website_blueprint_get', 'website_blueprint_validate', 'website_blueprint_update', 'website_list', 'website_get', 'registry_components_list', 'registry_modules_list', 'registry_schemas_list', 'templates_search', 'website_generate', 'website_preview_start', 'website_preview_status', 'website_build', 'website_deploy', 'website_publish', 'website_publish_approve', 'website_unpublish', 'website_status', 'website_logs', 'website_restart', 'website_stop', 'website_rollback', 'website_admin_generate', 'website_delete', 'operation_get', 'website_preview_stop', 'ports_list', 'ports_reserved_set', 'cloudflare_routes_list', 'cloudflare_reconcile', 'website_members_list']) {
      expect(names, required).toContain(required);
    }
    for (const t of tools.tools) {
      expect(t.inputSchema?.type, t.name).toBe('object');
    }
  });

  it('registry tools return typed, filtered results', async () => {
    const comps = await call('registry_components_list', { category: 'business' });
    expect(comps.data.items.map((c: { name: string }) => c.name)).toEqual(expect.arrayContaining(['MenuSection', 'BookingForm', 'ProductGrid']));
    const mods = await call('registry_modules_list', { query: 'booking' });
    expect(mods.data.items[0].name).toBe('booking');
    const schemas = await call('registry_schemas_list', { entity: 'Reservation' });
    expect(schemas.data.items[0].name).toBe('booking');
    const tpls = await call('templates_search', { category: 'restaurant' });
    expect(tpls.data.items.map((t: { id: string }) => t.id)).toContain('restaurant-premium');
  });

  it('enforces auth: unauthenticated callers get UNAUTHORIZED', async () => {
    const anon = buildMcpServer({ platform, auth: { resolvePrincipal: async () => null } });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await anon.connect(st);
    const c = new Client({ name: 'anon', version: '1.0.0' });
    await c.connect(ct);
    const r = await c.callTool({ name: 'website_create', arguments: { intent: 'Create a restaurant called X' } });
    expect(r.isError).toBe(true);
    expect(JSON.parse((r.content as Array<{ text: string }>)[0]!.text).error.code).toBe('UNAUTHORIZED');
    await c.close(); await anon.close();
  });

  it('enforces RBAC: a viewer cannot create websites', async () => {
    const viewerServer = buildMcpServer({ platform, auth: { resolvePrincipal: async () => viewer } });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await viewerServer.connect(st);
    const c = new Client({ name: 'viewer', version: '1.0.0' });
    await c.connect(ct);
    const r = await c.callTool({ name: 'website_create', arguments: { intent: 'Create a restaurant called X' } });
    expect(r.isError).toBe(true);
    expect(JSON.parse((r.content as Array<{ text: string }>)[0]!.text).error.code).toBe('FORBIDDEN');
    await c.close(); await viewerServer.close();
  });

  it('website_create → blueprint_get → validate → blueprint_update creates a new version', async () => {
    const created = await call('website_create', { intent: 'Create a modern restaurant website called Test Bistro MCP. Use a premium design with a menu, reservations, customer authentication, and an admin dashboard.' });
    expect(created.data.status).toBe('created');
    const wid = created.data.website_id as string;
    expect(created.data.template_id).toBe('restaurant-premium');

    const bp = await call('website_blueprint_get', { website_id: wid });
    expect(bp.data.version).toBe(1);
    expect(bp.data.blueprint.project.name).toBe('Test Bistro MCP');

    const val = await call('website_blueprint_validate', { website_id: wid });
    expect(val.data.status).toBe('valid');
    expect(val.data.planned.modules).toEqual(expect.arrayContaining(['auth@1.0.0', 'booking@1.0.0', 'products@1.0.0']));

    const upd = await call('website_blueprint_update', { website_id: wid, blueprint_patch: { design: { theme: 'noir' } }, note: 'theme tweak' });
    expect(upd.data.version).toBe(2);
    expect(upd.data.changes).toContain('design system changed');

    const bp2 = await call('website_blueprint_get', { website_id: wid });
    expect(bp2.data.version).toBe(2);
    expect(bp2.data.versions).toHaveLength(2);

    const st = await call('website_status', { website_id: wid });
    expect(st.data.blueprint_version).toBe(2);
    expect(st.data.lifecycle).toBe('blueprint_validated');

    // cleanup
    const del = await call('website_delete', { website_id: wid, confirmation: created.data.slug });
    expect(del.data.status).toBe('deleted');
  });

  it('validates bad input with structured errors (422-style)', async () => {
    const r = await call('website_create', { intent: 'Create a website', template_id: 'no-such-template' });
    // unknown template falls back with warning, not an error
    expect(r.data.status).toBe('created');
    await call('website_delete', { website_id: r.data.website_id, confirmation: r.data.slug });
    const bad = await call('website_blueprint_update', { website_id: 'web_does_not_exist', blueprint_patch: { 'project': { name: 'x' } } });
    expect(bad.isError).toBe(true);
    expect(['NOT_FOUND', 'FORBIDDEN']).toContain(bad.data.error.code);
  });

  it('operation_get returns a structured NOT_FOUND for unknown operations', async () => {
    const r = await call('operation_get', { operation_id: 'op_missing' });
    expect(r.isError).toBe(true);
    expect(r.data.error.code).toBe('NOT_FOUND');
  });

  it('ports tools respect RBAC and report range/utilization', async () => {
    const r = await call('ports_list');
    expect(r.data.range).toEqual({ start: 3950, end: 3960 });
    expect(r.data.utilization.total).toBe(11);
    const viewers = buildMcpServer({ platform, auth: { resolvePrincipal: async () => viewer } });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await viewers.connect(st);
    const c = new Client({ name: 'v2', version: '1.0.0' });
    await c.connect(ct);
    const denied = await c.callTool({ name: 'ports_list', arguments: {} });
    expect(JSON.parse((denied.content as Array<{ text: string }>)[0]!.text).error.code).toBe('FORBIDDEN');
    await c.close(); await viewers.close();
  });

  it('idempotency: website_create with same idempotency_key does not create a duplicate', async () => {
    const key = `idem-x-${Date.now()}`;
    const first = await call('website_create', { intent: 'Create a blog called Idem Two about craft', idempotency_key: key });
    const second = await call('website_create', { intent: 'Create a blog called Idem Two about craft', idempotency_key: key });
    expect(second.data.website_id).toBe(first.data.website_id);
    const s = await call('website_status', { website_id: first.data.website_id });
    expect(s.data.lifecycle).toBe('blueprint_validated');
    await call('website_delete', { website_id: first.data.website_id, confirmation: first.data.slug });
    void membershipsRepo;
  });
});
