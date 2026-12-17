import { describe, expect, it, vi } from 'vitest';
import { cloudflareClient, cloudflareService, normalizeHostname, hostnameUnderBaseDomains, CloudflareError } from '../src/cloudflare.js';
import { deterministicProvider, extractName, extractHostname, extractHostname as _h, createAIProvider } from '../src/ai.js';
import { loadConfig } from '@webfactory/db';
import type { DomainRouteRecord } from '@webfactory/db';

void _h;

// ── Hostname helpers ────────────────────────────────────────────────────────
describe('hostname validation', () => {
  it('normalizes and validates FQDNs', () => {
    expect(normalizeHostname('  Atlas-Restaurant.My-Domain.com. ')).toBe('atlas-restaurant.my-domain.com');
    expect(() => normalizeHostname('nope')).toThrow(/valid hostname/i);
    expect(() => normalizeHostname('bad_host.example.com')).toThrow(/valid hostname/i);
    expect(() => normalizeHostname('example.com')).toThrow(/subdomain/i); // apex not assignable
  });
  it('enforces base domains when configured', () => {
    expect(hostnameUnderBaseDomains('a.example.com', ['example.com'])).toBe(true);
    expect(hostnameUnderBaseDomains('a.evil.com', ['example.com'])).toBe(false);
    expect(hostnameUnderBaseDomains('anything.dev', [])).toBe(true);
  });
});

// ── In-memory fake Cloudflare API ───────────────────────────────────────────
class FakeCf {
  tunnelConfig: { ingress: Array<{ hostname?: string; service: string }>; [key: string]: unknown } = { ingress: [{ hostname: 'existing.example.com', service: 'http://localhost:4999' }, { service: 'http_status:404' }], 'warp-routing': { enabled: false } };
  dns: Array<{ id: string; type: string; name: string; content: string }> = [];
  calls: Array<{ method: string; path: string; body?: unknown }> = [];
  failNext: { status: number; message: string } | null = null;
  fetchImpl: typeof fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    this.calls.push({ method, path: u.pathname, body });
    if (this.failNext) { const f = this.failNext; this.failNext = null; return new Response(JSON.stringify({ success: false, errors: [{ code: 1000, message: f.message }] }), { status: f.status }); }
    const p = u.pathname;
    if (method === 'GET' && p.endsWith('/configurations')) return Response.json({ success: true, result: { config: this.tunnelConfig } });
    if (method === 'PUT' && p.endsWith('/configurations')) { this.tunnelConfig = body.config; return Response.json({ success: true, result: { config: this.tunnelConfig } }); }
    if (method === 'GET' && p.includes('/dns_records')) {
      const name = u.searchParams.get('name');
      const rows = name ? this.dns.filter((d) => d.name === name.toLowerCase()) : this.dns;
      return Response.json({ success: true, result: rows });
    }
    if (method === 'POST' && p.endsWith('/dns_records')) { const rec = { id: `dns_${this.dns.length + 1}`, type: body.type, name: body.name, content: body.content }; this.dns.push(rec); return Response.json({ success: true, result: rec }); }
    if (method === 'PUT' && p.includes('/dns_records/')) { const id = p.split('/').pop(); const rec = this.dns.find((d) => d.id === id); if (rec) { rec.name = body.name; rec.content = body.content; } return Response.json({ success: true, result: rec }); }
    if (method === 'DELETE' && p.includes('/dns_records/')) { const id = p.split('/').pop(); this.dns = this.dns.filter((d) => d.id !== id); return Response.json({ success: true, result: { id } }); }
    return Response.json({ success: false, errors: [{ code: 404, message: 'not found' }] }, { status: 404 });
  }) as typeof fetch;
}

describe('Cloudflare API client (mock server)', () => {
  it('reads the tunnel config and preserves existing ingress rules when adding one', async () => {
    const fake = new FakeCf();
    const client = cloudflareClient({ apiToken: 't', accountId: 'acc', tunnelId: 'tun', baseUrl: 'https://cf.test/client/v4', fetchImpl: fake.fetchImpl });
    const cfg = await client.getTunnelConfig();
    expect(cfg.ingress[0].hostname).toBe('existing.example.com');
    await client.putTunnelConfig({ ...cfg, ingress: [...cfg.ingress.filter((r) => r.hostname), { hostname: 'new.example.com', service: 'http://localhost:3005' }] });
    // catch-all was re-added automatically at the end
    expect(fake.tunnelConfig.ingress[fake.tunnelConfig.ingress.length - 1].service).toBe('http_status:404');
    expect(fake.tunnelConfig.ingress.filter((r) => r.hostname)).toHaveLength(2);
    // operator fields like warp-routing are preserved verbatim on write
    expect(fake.tunnelConfig['warp-routing']).toEqual({ enabled: false });
  });

  it('rejects with a CloudflareError carrying a sanitized message and never leaks the token', async () => {
    const fake = new FakeCf();
    const client = cloudflareClient({ apiToken: 'super-secret-token', accountId: 'acc', tunnelId: 'tun', baseUrl: 'https://cf.test/client/v4', fetchImpl: fake.fetchImpl });
    fake.failNext = { status: 403, message: 'Authentication error' };
    await expect(client.getTunnelConfig()).rejects.toBeInstanceOf(CloudflareError);
    try { await client.getTunnelConfig(); } catch (e) { expect((e as Error).message).not.toContain('super-secret-token'); }
    void client; await expect(client.getTunnelConfig()).resolves.toBeDefined();
  });

  it('creates and deletes a DNS CNAME record', async () => {
    const fake = new FakeCf();
    const client = cloudflareClient({ apiToken: 't', accountId: 'acc', tunnelId: 'tun', baseUrl: 'https://cf.test/client/v4', fetchImpl: fake.fetchImpl });
    const rec = await client.createCname('zone1', { name: 'a.example.com', target: 'tun.cfargotunnel.com' });
    expect(fake.dns).toHaveLength(1);
    await client.deleteDnsRecord('zone1', rec.id);
    expect(fake.dns).toHaveLength(0);
  });
});

// ── Publisher state machine with an in-memory route repository ──────────────
function inMemoryRoutes() {
  const rows = new Map<string, DomainRouteRecord>();
  const mk = {
    create: vi.fn(async (input: { id: string; websiteId: string; deploymentId?: string | null; hostname: string; port: number; state: string; approvalRequired?: boolean; approvalRef?: string | null }): Promise<DomainRouteRecord> => {
      const r: DomainRouteRecord = { id: input.id, websiteId: input.websiteId, deploymentId: input.deploymentId ?? null, hostname: input.hostname, port: input.port, tunnelRef: null, dnsRecordId: null, state: input.state, approvalRequired: input.approvalRequired ?? true, approvalRef: input.approvalRef ?? null, publishedAt: null, lastError: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      rows.set(r.id, r); return r;
    }),
    findById: vi.fn(async (id: string) => rows.get(id) ?? null),
    findByHostname: vi.fn(async (h: string) => [...rows.values()].find((r) => r.hostname === h.toLowerCase()) ?? null),
    listForWebsite: vi.fn(async (wid: string) => [...rows.values()].filter((r) => r.websiteId === wid)),
    listAll: vi.fn(async () => [...rows.values()]),
    update: vi.fn(async (id: string, patch: Partial<DomainRouteRecord>) => { const r = rows.get(id); if (!r) return null; Object.assign(r, patch, { updatedAt: new Date().toISOString() }); return r; }),
    delete: vi.fn(async (id: string) => rows.delete(id)),
    counts: vi.fn(async () => ({ active: 0, pendingApproval: 0, failed: 0 })),
  };
  return { rows, mk };
}

describe('publish approval flow', () => {
  const cfCfg = loadConfig({ portRangeStart: 3000, portRangeEnd: 4000, portReserved: [], cloudflare: { enabled: true, apiToken: 'token-abc', accountId: 'acc', tunnelId: 'tun', zoneId: 'zone', baseDomains: ['example.com'], requireApproval: true } });

  it('request() leaves the route pending approval and makes NO external call', async () => {
    const fake = new FakeCf();
    const repo = inMemoryRoutes();
    const svc = cloudflareServiceWithRepo(repo.mk, cfCfg, fake, { ok: true, status: 200 });
    const { route, requiresApproval } = await svc.request({ websiteId: 'web_1', deploymentId: 'dep_1', hostname: 'atlas-restaurant.example.com', port: 3001 });
    expect(requiresApproval).toBe(true);
    expect(route.state).toBe('pending_approval');
    expect(fake.calls).toHaveLength(0);
  });

  it('approve() updates tunnel ingress (preserving existing rules), creates DNS CNAME, marks active', async () => {
    const fake = new FakeCf();
    const repo = inMemoryRoutes();
    const svc = cloudflareServiceWithRepo(repo.mk, cfCfg, fake, { ok: true, status: 200 });
    const { route } = await svc.request({ websiteId: 'web_1', deploymentId: 'dep_1', hostname: 'atlas-restaurant.example.com', port: 3001 });
    const published = await svc.approve(route.id, 'ticket-42');
    expect(published.state).toBe('active');
    expect(published.approvalRef).toBe('ticket-42');
    expect(published.publishedAt).toBeTruthy();
    const rules = fake.tunnelConfig.ingress.filter((r) => r.hostname);
    expect(rules).toEqual(expect.arrayContaining([
      { hostname: 'existing.example.com', service: 'http://localhost:4999' },
      { hostname: 'atlas-restaurant.example.com', service: 'http://localhost:3001' },
    ]));
    expect(fake.dns[0]).toMatchObject({ name: 'atlas-restaurant.example.com', content: 'tun.cfargotunnel.com' });
    // approve is idempotent when already active
    const callsBefore = fake.calls.length;
    const again = await svc.approve(route.id, 'ticket-42');
    expect(again.state).toBe('active');
    expect(fake.calls.length).toBe(callsBefore);
  });

  it('rejects duplicate hostnames across websites', async () => {
    const fake = new FakeCf();
    const repo = inMemoryRoutes();
    const svc = cloudflareServiceWithRepo(repo.mk, cfCfg, fake, { ok: true, status: 200 });
    await svc.request({ websiteId: 'web_1', deploymentId: 'dep_1', hostname: 'atlas-restaurant.example.com', port: 3001 });
    await expect(svc.request({ websiteId: 'web_2', deploymentId: 'dep_2', hostname: 'atlas-restaurant.example.com', port: 3002 })).rejects.toMatchObject({ code: 'HOSTNAME_TAKEN' });
  });

  it('rejects hostnames outside the allowed base domains', async () => {
    const fake = new FakeCf();
    const repo = inMemoryRoutes();
    const svc = cloudflareServiceWithRepo(repo.mk, cfCfg, fake, { ok: true, status: 200 });
    await expect(svc.request({ websiteId: 'web_1', deploymentId: 'dep_1', hostname: 'x.evil.org', port: 3001 })).rejects.toMatchObject({ code: 'HOSTNAME_INVALID' });
  });

  it('records a safe failure state when Cloudflare errors during approve', async () => {
    const fake = new FakeCf();
    const repo = inMemoryRoutes();
    const svc = cloudflareServiceWithRepo(repo.mk, cfCfg, fake, { ok: true, status: 200 });
    const { route } = await svc.request({ websiteId: 'web_1', deploymentId: 'dep_1', hostname: 'atlas-restaurant.example.com', port: 3001 });
    fake.failNext = { status: 500, message: 'internal problem' };
    await expect(svc.approve(route.id, 'ticket-1')).rejects.toBeInstanceOf(CloudflareError);
    const after = await svc.status(route.id);
    expect(after.route.state).toBe('failed');
    expect(after.route.lastError).toContain('internal problem');
    expect(after.route.lastError).not.toContain('token-abc');
    // retry succeeds
    const ok = await svc.approve(route.id, 'ticket-1');
    expect(ok.state).toBe('active');
  });

  it('unpublish() removes the ingress rule and DNS record and marks inactive', async () => {
    const fake = new FakeCf();
    const repo = inMemoryRoutes();
    const svc = cloudflareServiceWithRepo(repo.mk, cfCfg, fake, { ok: true, status: 200 });
    const { route } = await svc.request({ websiteId: 'web_1', deploymentId: 'dep_1', hostname: 'atlas-restaurant.example.com', port: 3001 });
    await svc.approve(route.id, 'ticket-1');
    const off = await svc.unpublish(route.id);
    expect(off.state).toBe('inactive');
    expect(fake.tunnelConfig.ingress.filter((r) => r.hostname).map((r) => r.hostname)).toEqual(['existing.example.com']);
    expect(fake.dns).toHaveLength(0);
  });

  it('reconcile() reports drift only for WebFactory-managed routes and preserves operator rules when fixing', async () => {
    const fake = new FakeCf();
    const repo = inMemoryRoutes();
    const svc = cloudflareServiceWithRepo(repo.mk, cfCfg, fake, { ok: true, status: 200 });
    const { route } = await svc.request({ websiteId: 'web_1', deploymentId: 'dep_1', hostname: 'atlas-restaurant.example.com', port: 3001 });
    await svc.approve(route.id, 'ticket-1');
    // Operator removes our rule and adds their own; an old WebFactory route is left behind in the tunnel.
    fake.tunnelConfig = { ingress: [{ hostname: 'existing.example.com', service: 'http://localhost:4999' }, { hostname: 'stray.example.com', service: 'http://localhost:1' }, { hostname: 'old-site.example.com', service: 'http://localhost:3009' }, { service: 'http_status:404' }], 'warp-routing': { enabled: false } };
    const old = await svc.request({ websiteId: 'web_2', deploymentId: 'dep_2', hostname: 'old-site.example.com', port: 3009 });
    await svc.approve(old.route.id, 't');
    await svc.unpublish(old.route.id); // inactive in WebFactory but re-add to tunnel to simulate drift
    fake.tunnelConfig = { ingress: [{ hostname: 'existing.example.com', service: 'http://localhost:4999' }, { hostname: 'stray.example.com', service: 'http://localhost:1' }, { hostname: 'old-site.example.com', service: 'http://localhost:3009' }, { service: 'http_status:404' }], 'warp-routing': { enabled: false } };
    const drift = await svc.reconcile(false);
    const issues = drift.drift.map((d) => `${d.hostname}:${d.issue}`).join(' | ');
    expect(issues).toContain('atlas-restaurant.example.com:missing in tunnel configuration');
    expect(issues).toContain('old-site.example.com:route is inactive in WebFactory but still present in tunnel configuration');
    expect(drift.drift.some((d) => d.hostname === 'stray.example.com' || d.hostname === 'existing.example.com')).toBe(false);
    expect(drift.unmanaged).toEqual(expect.arrayContaining(['existing.example.com', 'stray.example.com']));
    const fixed = await svc.reconcile(true);
    expect(fixed.fixed).toBe(true);
    const hostnames = fake.tunnelConfig.ingress.filter((r) => r.hostname).map((r) => r.hostname);
    // operator rules preserved, stale managed rule removed, active route restored, catch-all + warp-routing kept
    expect(hostnames).toEqual(expect.arrayContaining(['existing.example.com', 'stray.example.com', 'atlas-restaurant.example.com']));
    expect(hostnames).not.toContain('old-site.example.com');
    expect(fake.tunnelConfig.ingress[fake.tunnelConfig.ingress.length - 1].service).toBe('http_status:404');
    expect(fake.tunnelConfig['warp-routing']).toEqual({ enabled: false });
    const after = await svc.reconcile(false);
    expect(after.drift).toEqual([]);
  });

  it('approve without Cloudflare configured fails with a clear actionable error', async () => {
    const repo = inMemoryRoutes();
    const disabled = loadConfig({ cloudflare: { enabled: false, apiToken: '', accountId: '', tunnelId: '', zoneId: '', baseDomains: [], requireApproval: true } });
    const svc = cloudflareServiceWithRepo(repo.mk, disabled, new FakeCf(), { ok: true, status: 200 });
    const { route } = await svc.request({ websiteId: 'web_1', deploymentId: 'dep_1', hostname: 'atlas-restaurant.example.com', port: 3001 });
    await expect(svc.approve(route.id, 'x')).rejects.toMatchObject({ code: 'CLOUDFLARE_ERROR' });
  });
});

function cloudflareServiceWithRepo(repo: ReturnType<typeof inMemoryRoutes>['mk'], config: ReturnType<typeof loadConfig>, fake: FakeCf, probe: { ok: boolean; status: number }) {
  return cloudflareService({
    pool: {} as never,
    config,
    routeRepo: repo as never,
    client: cloudflareClient({ apiToken: config.cloudflare.apiToken, accountId: config.cloudflare.accountId, tunnelId: config.cloudflare.tunnelId, baseUrl: 'https://cf.test/client/v4', fetchImpl: fake.fetchImpl }),
    probeUrl: async () => probe,
  });
}

describe('publish robustness', () => {
  const cfCfg = loadConfig({ portRangeStart: 3000, portRangeEnd: 4000, portReserved: [], cloudflare: { enabled: true, apiToken: 'token-abc', accountId: 'acc', tunnelId: 'tun', zoneId: 'zone', baseDomains: ['example.com'], requireApproval: true } });

  function fakeSettingsPool() {
    const store = new Map<string, unknown>();
    const pool = {
      query: async (text: string, params: unknown[] = []) => {
        if (/^SELECT value FROM settings/i.test(text)) return { rows: store.has(String(params[0])) ? [{ value: store.get(String(params[0])) }] : [], rowCount: 1 };
        if (/^INSERT INTO settings/i.test(text)) { store.set(String(params[0]), JSON.parse(String(params[1]))); return { rows: [], rowCount: 1 }; }
        return { rows: [], rowCount: 0 };
      },
    };
    return { pool, store };
  }

  it('re-publishing the same hostname for the same website is idempotent (updates target, no HOSTNAME_TAKEN)', async () => {
    const fake = new FakeCf();
    const repo = inMemoryRoutes();
    const svc = cloudflareServiceWithRepo(repo.mk, cfCfg, fake, { ok: true, status: 200 });
    const first = await svc.request({ websiteId: 'web_1', deploymentId: 'dep_1', hostname: 'atlas-restaurant.example.com', port: 3001 });
    await svc.approve(first.route.id, 'ticket-1');
    const again = await svc.request({ websiteId: 'web_1', deploymentId: 'dep_2', hostname: 'atlas-restaurant.example.com', port: 3002, approveNow: true, approvalRef: 'ticket-2' });
    expect(again.requiresApproval).toBe(false);
    expect(again.route.id).toBe(first.route.id);
    expect(again.route.state).toBe('active');
    expect(again.route.port).toBe(3002);
    const rules = fake.tunnelConfig.ingress.filter((r) => r.hostname === 'atlas-restaurant.example.com');
    expect(rules).toEqual([{ hostname: 'atlas-restaurant.example.com', service: 'http://localhost:3002' }]);
    // still taken for a different website
    await expect(svc.request({ websiteId: 'web_2', deploymentId: 'dep_9', hostname: 'atlas-restaurant.example.com', port: 3003 })).rejects.toMatchObject({ code: 'HOSTNAME_TAKEN' });
  });

  it('a partial/empty Cloudflare config read never drops known hostname rules (snapshot guard)', async () => {
    const fake = new FakeCf();
    const repo = inMemoryRoutes();
    const { pool } = fakeSettingsPool();
    const svc = cloudflareService({
      pool: pool as never, config: cfCfg, routeRepo: repo.mk as never, probeUrl: async () => ({ ok: true, status: 200 }),
      client: cloudflareClient({ apiToken: 't', accountId: 'acc', tunnelId: 'tun', baseUrl: 'https://cf.test/client/v4', fetchImpl: fake.fetchImpl }),
    });
    // 1) first publish reads the real config (existing.example.com) and stores the snapshot
    const r1 = await svc.request({ websiteId: 'web_1', deploymentId: 'dep_1', hostname: 'one.example.com', port: 3001, approveNow: true, approvalRef: 't' });
    expect(r1.route.state).toBe('active');
    expect(fake.tunnelConfig.ingress.filter((r) => r.hostname).map((r) => r.hostname)).toEqual(['existing.example.com', 'one.example.com']);
    // 2) simulate a partial read: Cloudflare returns only the catch-all
    fake.tunnelConfig = { ingress: [{ service: 'http_status:404' }], 'warp-routing': { enabled: false } };
    const r2 = await svc.request({ websiteId: 'web_2', deploymentId: 'dep_2', hostname: 'two.example.com', port: 3002, approveNow: true, approvalRef: 't' });
    expect(r2.route.state).toBe('active');
    // existing + previously published rules were restored from the snapshot and kept
    const hostnames = fake.tunnelConfig.ingress.filter((r) => r.hostname).map((r) => r.hostname);
    expect(hostnames).toEqual(expect.arrayContaining(['existing.example.com', 'one.example.com', 'two.example.com']));
  });
});

describe('deterministic AI provider', () => {
  const provider = deterministicProvider();
  const PROMPT = 'Create a modern restaurant website called Atlas Restaurant. Use a premium design with a menu, reservations, customer authentication, and an admin dashboard. Publish it at atlas-restaurant.my-domain.com.';

  it('interprets the Atlas Restaurant request', async () => {
    const r = await provider.interpret({ intent: PROMPT });
    expect(r.template.id).toBe('restaurant-premium');
    expect(r.blueprint.project?.name).toBe('Atlas Restaurant');
    expect(r.blueprint.project?.slug).toBe('atlas-restaurant');
    expect(r.blueprint.domain?.hostname).toBe('atlas-restaurant.my-domain.com');
    const mods = (r.blueprint.modules ?? []).map((m) => m.name);
    expect(mods).toEqual(expect.arrayContaining(['auth', 'booking', 'products', 'notifications']));
    expect(r.blueprint.design?.colors?.primary).toBe('#8b3a1f'); // premium palette
    expect(r.explanation).toContain('restaurant-premium');
  });

  it('maps other industries to their templates', async () => {
    expect((await provider.interpret({ intent: 'Build a SaaS landing page with pricing for our analytics platform' })).template.id).toBe('saas-starter');
    expect((await provider.interpret({ intent: 'An online shop to sell handmade products with a cart' })).template.id).toBe('ecommerce-modern');
    expect((await provider.interpret({ intent: 'A minimal portfolio for a photographer' })).template.id).toBe('portfolio-minimal');
    expect((await provider.interpret({ intent: 'A hotel website with rooms and booking' })).template.id).toBe('hotel-boutique');
  });

  it('honours explicit template/name/slug overrides', async () => {
    const r = await provider.interpret({ intent: 'something', templateId: 'blog-editorial', name: 'Field Notes', slug: 'field-notes' });
    expect(r.template.id).toBe('blog-editorial');
    expect(r.blueprint.project?.name).toBe('Field Notes');
    expect(r.blueprint.project?.slug).toBe('field-notes');
  });

  it('extractName / extractHostname handle edge cases', () => {
    expect(extractName('Create a website called Blue Door Cafe selling coffee', 'x')).toBe('Blue Door Cafe');
    expect(extractName('make "The Daily Grind" a blog', 'x')).toBe('The Daily Grind');
    expect(extractName('no name here', 'Fallback')).toBe('Fallback');
    expect(extractHostname('Publish it at atlas-restaurant.my-domain.com.')).toBe('atlas-restaurant.my-domain.com');
    expect(extractHostname('no domain')).toBeNull();
  });

  it('createAIProvider defaults to deterministic when unconfigured', () => {
    expect(createAIProvider({ provider: 'none', httpEndpoint: '', httpApiKey: '', httpModel: '' }).name).toBe('deterministic');
  });
});
