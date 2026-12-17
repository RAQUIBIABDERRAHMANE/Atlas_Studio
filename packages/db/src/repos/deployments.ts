import type { DbPool, DbRow } from '../types.js';
import { withTransaction } from '../pool.js';

const toIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : null);

export interface DeploymentRecord {
  id: string;
  websiteId: string;
  revisionId: string;
  containerRef: string | null;
  containerName: string | null;
  imageRef: string | null;
  port: number | null;
  status: string;
  healthState: string;
  isActive: boolean;
  error: string | null;
  logsExcerpt: string;
  startedAt: string | null;
  stoppedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const mapDeployment = (r: DbRow): DeploymentRecord => ({
  id: r.id as string,
  websiteId: r.website_id as string,
  revisionId: r.revision_id as string,
  containerRef: (r.container_ref as string | null) ?? null,
  containerName: (r.container_name as string | null) ?? null,
  imageRef: (r.image_ref as string | null) ?? null,
  port: r.port === null || r.port === undefined ? null : Number(r.port),
  status: r.status as string,
  healthState: r.health_state as string,
  isActive: Boolean(r.is_active),
  error: (r.error as string | null) ?? null,
  logsExcerpt: (r.logs_excerpt as string) ?? '',
  startedAt: toIso(r.started_at),
  stoppedAt: toIso(r.stopped_at),
  createdAt: toIso(r.created_at)!,
  updatedAt: toIso(r.updated_at)!,
});

export function deploymentsRepo(pool: DbPool) {
  return {
    async create(input: { id: string; websiteId: string; revisionId: string; imageRef?: string | null; port?: number | null }): Promise<DeploymentRecord> {
      const r = await pool.query(
        `INSERT INTO deployments (id, website_id, revision_id, image_ref, port) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [input.id, input.websiteId, input.revisionId, input.imageRef ?? null, input.port ?? null],
      );
      return mapDeployment(r.rows[0]!);
    },
    async findById(id: string): Promise<DeploymentRecord | null> {
      const r = await pool.query('SELECT * FROM deployments WHERE id = $1', [id]);
      return r.rows[0] ? mapDeployment(r.rows[0]) : null;
    },
    async activeForWebsite(websiteId: string): Promise<DeploymentRecord | null> {
      const r = await pool.query('SELECT * FROM deployments WHERE website_id = $1 AND is_active = true LIMIT 1', [websiteId]);
      return r.rows[0] ? mapDeployment(r.rows[0]) : null;
    },
    async listForWebsite(websiteId: string): Promise<DeploymentRecord[]> {
      const r = await pool.query('SELECT * FROM deployments WHERE website_id = $1 ORDER BY created_at DESC', [websiteId]);
      return r.rows.map(mapDeployment);
    },
    async listActive(): Promise<DeploymentRecord[]> {
      const r = await pool.query('SELECT * FROM deployments WHERE is_active = true ORDER BY updated_at DESC');
      return r.rows.map(mapDeployment);
    },
    async update(id: string, patch: Partial<Pick<DeploymentRecord, 'containerRef' | 'containerName' | 'imageRef' | 'port' | 'status' | 'healthState' | 'isActive' | 'error' | 'logsExcerpt' | 'startedAt' | 'stoppedAt'>>): Promise<DeploymentRecord | null> {
      const map: Record<string, string> = {
        containerRef: 'container_ref', containerName: 'container_name', imageRef: 'image_ref', port: 'port',
        status: 'status', healthState: 'health_state', isActive: 'is_active', error: 'error',
        logsExcerpt: 'logs_excerpt', startedAt: 'started_at', stoppedAt: 'stopped_at',
      };
      const sets: string[] = [];
      const params: unknown[] = [];
      let i = 1;
      for (const [k, col] of Object.entries(map)) {
        const v = (patch as Record<string, unknown>)[k];
        if (v !== undefined) { sets.push(`${col} = $${i++}`); params.push(v); }
      }
      if (sets.length === 0) return this.findById(id);
      sets.push('updated_at = now()');
      params.push(id);
      const r = await pool.query(`UPDATE deployments SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`, params);
      return r.rows[0] ? mapDeployment(r.rows[0]) : null;
    },
    /** Atomically make `id` the only active deployment for the website. */
    async activate(id: string, websiteId: string): Promise<void> {
      await withTransaction(pool, async (c) => {
        await c.query('UPDATE deployments SET is_active = false, updated_at = now() WHERE website_id = $1 AND is_active = true AND id <> $2', [websiteId, id]);
        await c.query('UPDATE deployments SET is_active = true, updated_at = now() WHERE id = $1', [id]);
      });
    },
    async deactivateAll(websiteId: string): Promise<void> {
      await pool.query('UPDATE deployments SET is_active = false, updated_at = now() WHERE website_id = $1 AND is_active = true', [websiteId]);
    },
    async counts(): Promise<{ active: number; healthy: number; failed: number }> {
      const r = await pool.query<{ active: string; healthy: string; failed: string }>(
        `SELECT count(*) FILTER (WHERE is_active)::text AS active,
                count(*) FILTER (WHERE is_active AND health_state = 'healthy')::text AS healthy,
                count(*) FILTER (WHERE status = 'failed' AND created_at > now() - interval '7 days')::text AS failed
         FROM deployments`,
      );
      const row = r.rows[0]!;
      return { active: Number(row.active), healthy: Number(row.healthy), failed: Number(row.failed) };
    },
  };
}

// ── Ports ───────────────────────────────────────────────────────────────────
export interface PortReservationRecord {
  port: number;
  purpose: string;
  websiteId: string | null;
  deploymentId: string | null;
  previewId: string | null;
  state: string;
  reservedAt: string;
  releasedAt: string | null;
}

const mapPort = (r: DbRow): PortReservationRecord => ({
  port: Number(r.port),
  purpose: r.purpose as string,
  websiteId: (r.website_id as string | null) ?? null,
  deploymentId: (r.deployment_id as string | null) ?? null,
  previewId: (r.preview_id as string | null) ?? null,
  state: r.state as string,
  reservedAt: toIso(r.reserved_at)!,
  releasedAt: toIso(r.released_at),
});

export function portsRepo(pool: DbPool) {
  return {
    /**
     * Atomically reserve one free port in `[start, end]` excluding `reserved`.
     * Uses a table-level advisory lock keyed on the range so concurrent callers serialize
     * and can never pick the same port. Released rows keep history (`state='released'`).
     */
    async allocate(input: { start: number; end: number; reserved: number[]; purpose: string; websiteId?: string | null; deploymentId?: string | null; previewId?: string | null; lease?: Record<string, unknown> }): Promise<number> {
      const reservedSorted = [...new Set(input.reserved)].filter((n) => Number.isInteger(n)).sort((a, b) => a - b);
      return withTransaction(pool, async (c) => {
        await c.query('SELECT pg_advisory_xact_lock(424242)');
        const usedRows = await c.query<{ port: number }>(`SELECT port FROM port_reservations WHERE state <> 'released'`);
        const used = new Set(usedRows.rows.map((r) => Number(r.port)));
        for (const p of reservedSorted) used.add(p);
        let candidate: number | null = null;
        for (let p = input.start; p <= input.end; p++) {
          if (!used.has(p)) { candidate = p; break; }
        }
        if (candidate === null) {
          throw Object.assign(new Error(`No free port available in range ${input.start}-${input.end} (${used.size} in use or reserved)`), { code: 'PORT_EXHAUSTED' });
        }
        await c.query(
          `INSERT INTO port_reservations (port, purpose, website_id, deployment_id, preview_id, state, lease_metadata)
           VALUES ($1, $2, $3, $4, $5, 'reserved', $6::jsonb)
           ON CONFLICT (port) DO UPDATE SET purpose = EXCLUDED.purpose, website_id = EXCLUDED.website_id,
             deployment_id = EXCLUDED.deployment_id, preview_id = EXCLUDED.preview_id, state = 'reserved',
             reserved_at = now(), released_at = NULL, lease_metadata = EXCLUDED.lease_metadata`,
          [candidate, input.purpose, input.websiteId ?? null, input.deploymentId ?? null, input.previewId ?? null, JSON.stringify(input.lease ?? {})],
        );
        return candidate;
      });
    },
    /** Reserve a specific port (used when re-asserting an existing assignment). Returns false when taken. */
    async reserveSpecific(input: { port: number; purpose: string; websiteId?: string | null; deploymentId?: string | null; previewId?: string | null }): Promise<boolean> {
      return withTransaction(pool, async (c) => {
        await c.query('SELECT pg_advisory_xact_lock(424242)');
        const existing = await c.query(`SELECT port FROM port_reservations WHERE port = $1 AND state <> 'released'`, [input.port]);
        if (existing.rows.length > 0) return false;
        await c.query(
          `INSERT INTO port_reservations (port, purpose, website_id, deployment_id, preview_id, state)
           VALUES ($1, $2, $3, $4, $5, 'reserved')
           ON CONFLICT (port) DO UPDATE SET purpose = EXCLUDED.purpose, website_id = EXCLUDED.website_id,
             deployment_id = EXCLUDED.deployment_id, preview_id = EXCLUDED.preview_id, state = 'reserved', reserved_at = now(), released_at = NULL`,
          [input.port, input.purpose, input.websiteId ?? null, input.deploymentId ?? null, input.previewId ?? null],
        );
        return true;
      });
    },
    async markActive(port: number, deploymentId?: string | null): Promise<void> {
      await pool.query(
        `UPDATE port_reservations SET state = 'active', deployment_id = COALESCE($2, deployment_id) WHERE port = $1 AND state <> 'released'`,
        [port, deploymentId ?? null],
      );
    },
    async markReleasing(port: number): Promise<void> {
      await pool.query(`UPDATE port_reservations SET state = 'releasing' WHERE port = $1 AND state <> 'released'`, [port]);
    },
    async release(port: number): Promise<boolean> {
      const r = await pool.query(`UPDATE port_reservations SET state = 'released', released_at = now() WHERE port = $1 AND state <> 'released'`, [port]);
      return (r.rowCount ?? 0) > 0;
    },
    async active(): Promise<PortReservationRecord[]> {
      const r = await pool.query(`SELECT * FROM port_reservations WHERE state <> 'released' ORDER BY port`);
      return r.rows.map(mapPort);
    },
    async find(port: number): Promise<PortReservationRecord | null> {
      const r = await pool.query('SELECT * FROM port_reservations WHERE port = $1', [port]);
      return r.rows[0] ? mapPort(r.rows[0]) : null;
    },
    async forWebsites(websiteIds: string[]): Promise<PortReservationRecord[]> {
      if (websiteIds.length === 0) return [];
      const r = await pool.query(`SELECT * FROM port_reservations WHERE website_id = ANY($1::text[]) AND state <> 'released'`, [websiteIds]);
      return r.rows.map(mapPort);
    },
    async history(limit = 100): Promise<PortReservationRecord[]> {
      const r = await pool.query('SELECT * FROM port_reservations ORDER BY reserved_at DESC LIMIT $1', [limit]);
      return r.rows.map(mapPort);
    },
  };
}

// ── Domain routes ───────────────────────────────────────────────────────────
export interface DomainRouteRecord {
  id: string;
  websiteId: string;
  deploymentId: string | null;
  hostname: string;
  port: number;
  tunnelRef: string | null;
  dnsRecordId: string | null;
  state: string;
  approvalRequired: boolean;
  approvalRef: string | null;
  publishedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

const mapRoute = (r: DbRow): DomainRouteRecord => ({
  id: r.id as string,
  websiteId: r.website_id as string,
  deploymentId: (r.deployment_id as string | null) ?? null,
  hostname: r.hostname as string,
  port: Number(r.port),
  tunnelRef: (r.tunnel_ref as string | null) ?? null,
  dnsRecordId: (r.dns_record_id as string | null) ?? null,
  state: r.state as string,
  approvalRequired: Boolean(r.approval_required),
  approvalRef: (r.approval_ref as string | null) ?? null,
  publishedAt: toIso(r.published_at),
  lastError: (r.last_error as string | null) ?? null,
  createdAt: toIso(r.created_at)!,
  updatedAt: toIso(r.updated_at)!,
});

export function routesRepo(pool: DbPool) {
  return {
    async create(input: { id: string; websiteId: string; deploymentId?: string | null; hostname: string; port: number; state: string; approvalRequired?: boolean; approvalRef?: string | null }): Promise<DomainRouteRecord> {
      const r = await pool.query(
        `INSERT INTO domain_routes (id, website_id, deployment_id, hostname, port, state, approval_required, approval_ref)
         VALUES ($1, $2, $3, lower($4), $5, $6, $7, $8) RETURNING *`,
        [input.id, input.websiteId, input.deploymentId ?? null, input.hostname, input.port, input.state, input.approvalRequired ?? true, input.approvalRef ?? null],
      );
      return mapRoute(r.rows[0]!);
    },
    async findById(id: string): Promise<DomainRouteRecord | null> {
      const r = await pool.query('SELECT * FROM domain_routes WHERE id = $1', [id]);
      return r.rows[0] ? mapRoute(r.rows[0]) : null;
    },
    async findByHostname(hostname: string): Promise<DomainRouteRecord | null> {
      const r = await pool.query('SELECT * FROM domain_routes WHERE lower(hostname) = lower($1)', [hostname]);
      return r.rows[0] ? mapRoute(r.rows[0]) : null;
    },
    async listForWebsite(websiteId: string): Promise<DomainRouteRecord[]> {
      const r = await pool.query('SELECT * FROM domain_routes WHERE website_id = $1 ORDER BY created_at DESC', [websiteId]);
      return r.rows.map(mapRoute);
    },
    async listAll(): Promise<DomainRouteRecord[]> {
      const r = await pool.query('SELECT * FROM domain_routes ORDER BY created_at DESC');
      return r.rows.map(mapRoute);
    },
    async update(id: string, patch: Partial<Pick<DomainRouteRecord, 'deploymentId' | 'port' | 'tunnelRef' | 'dnsRecordId' | 'state' | 'approvalRef' | 'publishedAt' | 'lastError' | 'hostname'>>): Promise<DomainRouteRecord | null> {
      const map: Record<string, string> = {
        deploymentId: 'deployment_id', port: 'port', tunnelRef: 'tunnel_ref', dnsRecordId: 'dns_record_id',
        state: 'state', approvalRef: 'approval_ref', publishedAt: 'published_at', lastError: 'last_error', hostname: 'hostname',
      };
      const sets: string[] = [];
      const params: unknown[] = [];
      let i = 1;
      for (const [k, col] of Object.entries(map)) {
        const v = (patch as Record<string, unknown>)[k];
        if (v !== undefined) { sets.push(`${col} = $${i++}`); params.push(v); }
      }
      if (sets.length === 0) return this.findById(id);
      sets.push('updated_at = now()');
      params.push(id);
      const r = await pool.query(`UPDATE domain_routes SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`, params);
      return r.rows[0] ? mapRoute(r.rows[0]) : null;
    },
    async delete(id: string): Promise<boolean> {
      const r = await pool.query('DELETE FROM domain_routes WHERE id = $1', [id]);
      return (r.rowCount ?? 0) > 0;
    },
    async counts(): Promise<{ active: number; pendingApproval: number; failed: number }> {
      const r = await pool.query<{ active: string; pending: string; failed: string }>(
        `SELECT count(*) FILTER (WHERE state = 'active')::text AS active,
                count(*) FILTER (WHERE state = 'pending_approval')::text AS pending,
                count(*) FILTER (WHERE state = 'failed')::text AS failed FROM domain_routes`,
      );
      const row = r.rows[0]!;
      return { active: Number(row.active), pendingApproval: Number(row.pending), failed: Number(row.failed) };
    },
  };
}
