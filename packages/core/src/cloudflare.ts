import { AppError, newId, redactString } from '@webfactory/shared';
import type { DbPool, PlatformConfig } from '@webfactory/db';
import { routesRepo, settingsRepo, type DomainRouteRecord } from '@webfactory/db';

const CF_API = 'https://api.cloudflare.com/client/v4';

export interface CfClientOptions {
  apiToken: string;
  accountId: string;
  tunnelId: string;
  baseUrl?: string; // override for tests (local mock server)
  fetchImpl?: typeof fetch;
}

export interface CfIngressRule {
  hostname?: string;
  service: string;
  path?: string;
  originRequest?: Record<string, unknown>;
}

export interface TunnelConfiguration {
  ingress: CfIngressRule[];
  /** Any other tunnel config fields (e.g. `warp-routing`) are preserved verbatim on write. */
  [key: string]: unknown;
}

interface CfEnvelope<T> {
  success: boolean;
  errors?: Array<{ code: number; message: string }>;
  result: T;
}

export class CloudflareError extends AppError {
  constructor(message: string, status = 502, details?: unknown) {
    super('CLOUDFLARE_ERROR', message, status, details);
  }
}

/** Typed Cloudflare API client for a remotely-managed tunnel: tunnel configuration + DNS records. */
export function cloudflareClient(opts: CfClientOptions) {
  const base = (opts.baseUrl ?? CF_API).replace(/\/+$/, '');
  const doFetch = opts.fetchImpl ?? fetch;

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!opts.apiToken) throw new CloudflareError('Cloudflare API token is not configured (CF_API_TOKEN)', 503);
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${opts.apiToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      throw new CloudflareError(`Cloudflare API request failed: ${redactString((e as Error).message)}`, 502);
    }
    const text = await res.text();
    let json: CfEnvelope<T> | null = null;
    try { json = JSON.parse(text) as CfEnvelope<T>; } catch { /* non-JSON */ }
    if (!res.ok || !json?.success) {
      const msgs = json?.errors?.map((er) => `${er.code}: ${er.message}`).join('; ') || text.slice(0, 300);
      const status = res.status === 401 || res.status === 403 ? 502 : res.status >= 400 && res.status < 500 ? 400 : 502;
      throw new CloudflareError(`Cloudflare API error (${res.status}): ${redactString(msgs)}`, status);
    }
    return json.result;
  }

  return {
    async getTunnelConfig(): Promise<TunnelConfiguration> {
      const result = await call<{ config?: TunnelConfiguration | null }>('GET', `/accounts/${opts.accountId}/cfd_tunnel/${opts.tunnelId}/configurations`);
      const cfg = result?.config;
      if (!cfg || !Array.isArray(cfg.ingress) || cfg.ingress.length === 0) {
        // Remotely-managed tunnels without an explicit config have the catch-all rule only.
        return { ingress: [{ service: 'http_status:404' }] };
      }
      // Keep every other field of the live config (e.g. warp-routing) so writes never drop operator settings.
      return { ...cfg, ingress: cfg.ingress };
    },

    async putTunnelConfig(config: TunnelConfiguration): Promise<void> {
      // Cloudflare requires a catch-all rule (no hostname) as the last ingress entry.
      const ingress = [...config.ingress];
      const last = ingress[ingress.length - 1];
      if (!last || last.hostname) ingress.push({ service: 'http_status:404' });
      // Spread the full config so fields we don't manage (warp-routing, originRequest, …) are preserved.
      await call('PUT', `/accounts/${opts.accountId}/cfd_tunnel/${opts.tunnelId}/configurations`, { config: { ...config, ingress } });
    },

    async listDnsRecords(zoneId: string, name?: string): Promise<Array<{ id: string; type: string; name: string; content: string; proxied?: boolean }>> {
      const q = name ? `?name=${encodeURIComponent(name)}&per_page=100` : '?per_page=100';
      return call('GET', `/zones/${zoneId}/dns_records${q}`);
    },

    async createCname(zoneId: string, record: { name: string; target: string; comment?: string }): Promise<{ id: string; name: string; content: string }> {
      return call('POST', `/zones/${zoneId}/dns_records`, {
        type: 'CNAME', name: record.name, content: record.target, proxied: true, ttl: 1, comment: record.comment ?? 'Managed by OpenBot WebFactory',
      });
    },

    async updateCname(zoneId: string, recordId: string, record: { name: string; target: string }): Promise<void> {
      await call('PUT', `/zones/${zoneId}/dns_records/${recordId}`, { type: 'CNAME', name: record.name, content: record.target, proxied: true, ttl: 1 });
    },

    async deleteDnsRecord(zoneId: string, recordId: string): Promise<void> {
      await call('DELETE', `/zones/${zoneId}/dns_records/${recordId}`);
    },
  };
}
export type CloudflareClient = ReturnType<typeof cloudflareClient>;

// ── Hostname validation ─────────────────────────────────────────────────────
const HOSTNAME_RE = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function normalizeHostname(input: string): string {
  const h = input.trim().toLowerCase().replace(/\.$/, '');
  if (!HOSTNAME_RE.test(h)) throw new AppError('HOSTNAME_INVALID', `'${input}' is not a valid hostname (expected something like restaurant.example.com)`, 422);
  if (h.split('.').length < 3 && !h.endsWith('.localhost')) {
    // Apex domains are not assignable to generated websites — require a subdomain.
    throw new AppError('HOSTNAME_INVALID', `'${h}' must be a subdomain such as name.${h}`, 422);
  }
  return h;
}

export function hostnameUnderBaseDomains(hostname: string, baseDomains: string[]): boolean {
  if (baseDomains.length === 0) return true;
  return baseDomains.some((d) => hostname === d || hostname.endsWith('.' + d.toLowerCase()));
}

// ── Publisher service ───────────────────────────────────────────────────────
export interface CloudflareServiceDeps {
  pool: DbPool;
  config: PlatformConfig;
  client?: CloudflareClient;
  /** Override reachability checker for tests. */
  probeUrl?: (url: string) => Promise<{ ok: boolean; status: number }>;
  /** Injectable route repository for tests; defaults to the Postgres-backed repo. */
  routeRepo?: CloudflareRouteRepo;
}

export type CloudflareRouteRepo = Pick<ReturnType<typeof routesRepo>, 'create' | 'findById' | 'findByHostname' | 'listForWebsite' | 'listAll' | 'update' | 'delete'>;

export function cloudflareService(deps: CloudflareServiceDeps) {
  const { pool, config } = deps;
  const repo = (deps.routeRepo ?? routesRepo(pool)) as ReturnType<typeof routesRepo>;
  const cf = config.cloudflare;
  const client = deps.client ?? cloudflareClient({ apiToken: cf.apiToken, accountId: cf.accountId, tunnelId: cf.tunnelId });
  const probe = deps.probeUrl ?? (async (url: string) => {
    try {
      const res = await fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000) });
      return { ok: res.status < 500, status: res.status };
    } catch {
      return { ok: false, status: 0 };
    }
  });

  const target = `${cf.tunnelId}.cfargotunnel.com`;
  // Ingress target for a site port: localhost when the tunnel connector runs on the site host, or the site host's LAN IP.
  const serviceFor = (port: number) => `http://${config.publicServiceHost}:${port}`;

  // ── Ingress snapshot guard ────────────────────────────────────────────────
  // Cloudflare config reads can be briefly partial/empty right after a write. If we wrote an ingress
  // built only from such a read, every other hostname in the tunnel would be dropped. We keep the last
  // known hostname rules for this tunnel and union them back in before every write.
  interface IngressSnapshot { tunnelId: string; ingress: CfIngressRule[] }
  async function loadSnapshot(): Promise<IngressSnapshot | null> {
    try { return await settingsRepo(pool).get<IngressSnapshot>('cf.ingress.snapshot'); } catch { return null; }
  }
  async function saveSnapshot(ingress: CfIngressRule[]): Promise<void> {
    try { await settingsRepo(pool).set('cf.ingress.snapshot', { tunnelId: cf.tunnelId, ingress: ingress.filter((r) => r.hostname) } satisfies IngressSnapshot); } catch { /* non-fatal */ }
  }
  /** Current hostname rules (excluding `exclude`) plus any last-known rules for this tunnel that the read didn't return. */
  async function preservedRules(cfg: TunnelConfiguration, exclude: Set<string>): Promise<CfIngressRule[]> {
    const current = cfg.ingress.filter((r) => r.hostname && !exclude.has(r.hostname.toLowerCase()));
    const seen = new Set(current.map((r) => r.hostname!.toLowerCase()));
    const snap = await loadSnapshot();
    const extra = snap && snap.tunnelId === cf.tunnelId
      ? (snap.ingress ?? []).filter((r) => r.hostname && !seen.has(r.hostname.toLowerCase()) && !exclude.has(r.hostname.toLowerCase()))
      : [];
    return [...current, ...extra];
  }
  async function readConfig(): Promise<TunnelConfiguration> {
    const cfg = await client.getTunnelConfig();
    if (cfg.ingress.some((r) => r.hostname)) await saveSnapshot(cfg.ingress);
    return cfg;
  }

  function assertConfigured(): void {
    if (!cf.enabled) throw new AppError('CLOUDFLARE_ERROR', 'Cloudflare integration is disabled (set CLOUDFLARE_ENABLED=true and credentials)', 503);
    if (!cf.apiToken || !cf.accountId || !cf.tunnelId) throw new AppError('CLOUDFLARE_ERROR', 'Cloudflare credentials are incomplete (CF_API_TOKEN, CF_ACCOUNT_ID, CF_TUNNEL_ID)', 503);
  }

  /** Validate + uniqueness check without mutating anything. Returns the normalized hostname. */
  async function validateHostname(raw: string, excludeRouteId?: string): Promise<string> {
    const hostname = normalizeHostname(raw);
    if (!hostnameUnderBaseDomains(hostname, cf.baseDomains)) {
      throw new AppError('HOSTNAME_INVALID', `Hostname '${hostname}' is not under an allowed domain (${cf.baseDomains.join(', ')})`, 422);
    }
    const existing = await repo.findByHostname(hostname);
    if (existing && existing.id !== excludeRouteId && existing.state !== 'inactive' && existing.state !== 'failed') {
      throw new AppError('HOSTNAME_TAKEN', `Hostname '${hostname}' is already assigned to another website`, 409);
    }
    return hostname;
  }

  return {
    validateHostname,
    getResolvedUrl(route: Pick<DomainRouteRecord, 'hostname'>): string {
      return `https://${route.hostname}`;
    },

    /**
     * Create a pending route (no external change). With CF_REQUIRE_APPROVAL the route stays
     * `pending_approval` until `approve` is called with an approval reference.
     */
    async request(input: { websiteId: string; deploymentId: string; hostname: string; port: number; approveNow?: boolean; approvalRef?: string | null }): Promise<{ route: DomainRouteRecord; requiresApproval: boolean }> {
      if (!cf.enabled) {
        // Publishing disabled: still validate + record the intent so the operator sees it.
        const hostname = await validateHostname(input.hostname);
        const route = await repo.create({ id: newId('route'), websiteId: input.websiteId, deploymentId: input.deploymentId, hostname, port: input.port, state: 'pending_approval', approvalRequired: true });
        return { route, requiresApproval: true };
      }
      const hostname = normalizeHostname(input.hostname);
      if (!hostnameUnderBaseDomains(hostname, cf.baseDomains)) {
        throw new AppError('HOSTNAME_INVALID', `Hostname '${hostname}' is not under an allowed domain (${cf.baseDomains.join(', ')})`, 422);
      }
      const existing = await repo.findByHostname(hostname);
      if (existing && existing.websiteId !== input.websiteId && existing.state !== 'inactive' && existing.state !== 'failed') {
        throw new AppError('HOSTNAME_TAKEN', `Hostname '${hostname}' is already assigned to another website`, 409);
      }
      const needsApproval = cf.requireApproval && !input.approveNow;
      if (existing && existing.websiteId === input.websiteId && existing.state !== 'inactive') {
        // Idempotent re-publish of the same hostname for the same website (e.g. after a redeploy or a tunnel change):
        // update the target port/deployment, then re-run the ingress + DNS upsert (or wait for approval again).
        await repo.update(existing.id, { deploymentId: input.deploymentId, port: input.port });
        if (needsApproval) return { route: (await repo.update(existing.id, { state: 'pending_approval' }))!, requiresApproval: true };
        return { route: await publishRoute((await repo.findById(existing.id))!, input.approvalRef ?? null), requiresApproval: false };
      }
      const route = await repo.create({ id: newId('route'), websiteId: input.websiteId, deploymentId: input.deploymentId, hostname, port: input.port, state: needsApproval ? 'pending_approval' : 'approved', approvalRequired: needsApproval, approvalRef: input.approvalRef ?? null });
      if (!needsApproval) return { route: await publishRoute(route, input.approvalRef ?? null), requiresApproval: false };
      return { route, requiresApproval: true };
    },

    /** Approve a pending route and configure the tunnel ingress + DNS CNAME, then verify reachability. */
    async approve(routeId: string, approvalRef: string): Promise<DomainRouteRecord> {
      assertConfigured();
      const route = await repo.findById(routeId);
      if (!route) throw new AppError('NOT_FOUND', `Route '${routeId}' was not found`, 404);
      if (route.state === 'active') return route;
      return publishRoute(route, approvalRef);
    },

    async unpublish(routeId: string): Promise<DomainRouteRecord> {
      const route = await repo.findById(routeId);
      if (!route) throw new AppError('NOT_FOUND', `Route '${routeId}' was not found`, 404);
      await repo.update(route.id, { state: 'unpublishing' });
      if (cf.enabled) {
        try {
          const cfg = await readConfig();
          const ingress = cfg.ingress.filter((r) => (r.hostname ?? '').toLowerCase() !== route.hostname);
          await client.putTunnelConfig({ ...cfg, ingress });
          await saveSnapshot(ingress);
          if (route.dnsRecordId && cf.zoneId) {
            try { await client.deleteDnsRecord(cf.zoneId, route.dnsRecordId); } catch { /* DNS record may already be gone */ }
          }
        } catch (e) {
          await repo.update(route.id, { state: 'failed', lastError: redactString((e as Error).message).slice(0, 500) });
          throw e;
        }
      }
      return (await repo.update(route.id, { state: 'inactive', dnsRecordId: null, lastError: null }))!;
    },

    /**
     * Reconcile desired (DB) vs actual (tunnel config): returns drift and optionally fixes it
     * by pushing ingress rules for all active routes and removing stale rules.
     */
    /**
     * Compare desired (WebFactory-managed routes) with the actual tunnel ingress.
     * Only hostnames that WebFactory owns (present in domain_routes) are ever modified:
     * operator-managed rules in the same tunnel are reported as `unmanaged` and preserved verbatim.
     */
    async reconcile(fix = false): Promise<{ drift: Array<{ hostname: string; issue: string }>; fixed: boolean; unmanaged: string[] }> {
      assertConfigured();
      const routes = await repo.listAll();
      const active = routes.filter((r) => r.state === 'active');
      const managed = new Map(routes.map((r) => [r.hostname.toLowerCase(), r]));
      const cfg = await readConfig();
      const desired = new Map(active.map((r) => [r.hostname.toLowerCase(), serviceFor(r.port)]));
      const actual = new Map(cfg.ingress.filter((r) => r.hostname).map((r) => [(r.hostname ?? '').toLowerCase(), r.service]));
      const drift: Array<{ hostname: string; issue: string }> = [];
      const unmanaged: string[] = [];

      // 1) Active WebFactory routes must exist in the tunnel with the right target.
      for (const [h, svc] of desired) {
        if (!actual.has(h)) drift.push({ hostname: h, issue: 'missing in tunnel configuration' });
        else if (actual.get(h) !== svc) drift.push({ hostname: h, issue: `points to ${actual.get(h)} instead of ${svc}` });
      }
      // 2) Ingress rules: stale rules for WebFactory routes that are no longer active are drift;
      //    anything else is an operator-managed rule and is left alone.
      for (const h of actual.keys()) {
        if (desired.has(h)) continue;
        const route = managed.get(h);
        if (route) drift.push({ hostname: h, issue: `route is ${route.state} in WebFactory but still present in tunnel configuration` });
        else unmanaged.push(h);
      }

      let fixed = false;
      if (fix && drift.length > 0) {
        // Preserve operator rules (and their order, incl. last-known ones from the snapshot) and the catch-all rules;
        // only add/replace WebFactory hostnames.
        const foreign = await preservedRules(cfg, new Set(managed.keys()));
        const catchAll = cfg.ingress.filter((r) => !r.hostname);
        const ours: CfIngressRule[] = active.map((r) => ({ hostname: r.hostname, service: serviceFor(r.port) }));
        const ingress: CfIngressRule[] = [...ours, ...foreign, ...(catchAll.length ? catchAll : [{ service: 'http_status:404' }])];
        await client.putTunnelConfig({ ...cfg, ingress });
        await saveSnapshot(ingress);
        fixed = true;
      }
      return { drift, fixed, unmanaged };
    },

    /** Current state from the outside (DB + optional live check). */
    async status(routeId: string): Promise<{ route: DomainRouteRecord; reachable: boolean | null; httpStatus: number | null }> {
      const route = await repo.findById(routeId);
      if (!route) throw new AppError('NOT_FOUND', `Route '${routeId}' was not found`, 404);
      if (route.state !== 'active') return { route, reachable: null, httpStatus: null };
      const p = await probe(`https://${route.hostname}/api/health`);
      return { route, reachable: p.ok, httpStatus: p.status };
    },
  };

  async function publishRoute(route: DomainRouteRecord, approvalRef: string | null): Promise<DomainRouteRecord> {
    assertConfigured();
    await repo.update(route.id, { state: 'provisioning', approvalRef, lastError: null });
    try {
      // 1) Tunnel ingress: preserve existing hostname rules (other sites + operator routes, incl. last-known ones
      //    from the snapshot if Cloudflare's read came back partial), upsert ours.
      const cfg = await readConfig();
      const others = await preservedRules(cfg, new Set([route.hostname.toLowerCase()]));
      const catchAll = cfg.ingress.filter((r) => !r.hostname);
      const ingress: CfIngressRule[] = [...others, { hostname: route.hostname, service: serviceFor(route.port) }, ...(catchAll.length ? catchAll : [{ service: 'http_status:404' }])];
      await client.putTunnelConfig({ ...cfg, ingress });
      await saveSnapshot(ingress);
      // 2) DNS: CNAME hostname → <tunnelId>.cfargotunnel.com (proxied).
      let dnsRecordId = route.dnsRecordId;
      if (cf.zoneId) {
        const existing = (await client.listDnsRecords(cf.zoneId, route.hostname)).filter((r) => r.name.toLowerCase() === route.hostname);
        if (existing[0]) {
          await client.updateCname(cf.zoneId, existing[0].id, { name: route.hostname, target });
          dnsRecordId = existing[0].id;
        } else {
          const created = await client.createCname(cf.zoneId, { name: route.hostname, target });
          dnsRecordId = created.id;
        }
      }
      const updated = (await repo.update(route.id, { state: 'active', tunnelRef: cf.tunnelId, dnsRecordId, publishedAt: new Date().toISOString(), lastError: null }))!;
      return updated;
    } catch (e) {
      const msg = redactString((e as Error).message).slice(0, 500);
      await repo.update(route.id, { state: 'failed', lastError: msg });
      throw e instanceof AppError ? e : new CloudflareError(msg);
    }
  }
}
export type CloudflareService = ReturnType<typeof cloudflareService>;
