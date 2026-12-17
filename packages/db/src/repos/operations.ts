import type { DbPool, DbRow } from '../types.js';

const toIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : null);

export interface OperationRecord {
  id: string;
  kind: string;
  websiteId: string | null;
  deploymentId: string | null;
  status: string;
  stage: string;
  progress: number;
  message: string;
  input: Record<string, unknown>;
  result: unknown;
  error: { code: string; message: string } | null;
  idempotencyKey: string | null;
  approvalRequired: boolean;
  approvedBy: string | null;
  approvedAt: string | null;
  requestedBy: string | null;
  correlationId: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
}

export interface OperationEventRecord {
  id: string;
  operationId: string;
  stage: string;
  status: string;
  progress: number;
  message: string;
  data: unknown;
  createdAt: string;
}

const mapOp = (r: DbRow): OperationRecord => ({
  id: r.id as string,
  kind: r.kind as string,
  websiteId: (r.website_id as string | null) ?? null,
  deploymentId: (r.deployment_id as string | null) ?? null,
  status: r.status as string,
  stage: r.stage as string,
  progress: Number(r.progress ?? 0),
  message: (r.message as string) ?? '',
  input: (r.input as Record<string, unknown>) ?? {},
  result: (r.result as unknown) ?? null,
  error: (r.error as OperationRecord['error']) ?? null,
  idempotencyKey: (r.idempotency_key as string | null) ?? null,
  approvalRequired: Boolean(r.approval_required),
  approvedBy: (r.approved_by as string | null) ?? null,
  approvedAt: toIso(r.approved_at),
  requestedBy: (r.requested_by as string | null) ?? null,
  correlationId: (r.correlation_id as string) ?? '',
  createdAt: toIso(r.created_at)!,
  startedAt: toIso(r.started_at),
  finishedAt: toIso(r.finished_at),
  updatedAt: toIso(r.updated_at)!,
});

const mapEvent = (r: DbRow): OperationEventRecord => ({
  id: r.id as string,
  operationId: r.operation_id as string,
  stage: r.stage as string,
  status: r.status as string,
  progress: Number(r.progress ?? 0),
  message: (r.message as string) ?? '',
  data: r.data ?? null,
  createdAt: toIso(r.created_at)!,
});

export function operationsRepo(pool: DbPool) {
  return {
    async create(input: { id: string; kind: string; websiteId?: string | null; deploymentId?: string | null; status?: string; stage?: string; progress?: number; message?: string; input?: Record<string, unknown>; idempotencyKey?: string | null; approvalRequired?: boolean; requestedBy?: string | null; correlationId?: string }): Promise<OperationRecord> {
      const r = await pool.query(
        `INSERT INTO operations (id, kind, website_id, deployment_id, status, stage, progress, message, input, idempotency_key, approval_required, requested_by, correlation_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13) RETURNING *`,
        [input.id, input.kind, input.websiteId ?? null, input.deploymentId ?? null, input.status ?? 'queued', input.stage ?? 'queued', input.progress ?? 0, input.message ?? '', JSON.stringify(input.input ?? {}), input.idempotencyKey ?? null, input.approvalRequired ?? false, input.requestedBy ?? null, input.correlationId ?? ''],
      );
      return mapOp(r.rows[0]!);
    },
    async findById(id: string): Promise<OperationRecord | null> {
      const r = await pool.query('SELECT * FROM operations WHERE id = $1', [id]);
      return r.rows[0] ? mapOp(r.rows[0]) : null;
    },
    async findByIdempotencyKey(key: string): Promise<OperationRecord | null> {
      const r = await pool.query('SELECT * FROM operations WHERE idempotency_key = $1', [key]);
      return r.rows[0] ? mapOp(r.rows[0]) : null;
    },
    async update(id: string, patch: Partial<Pick<OperationRecord, 'status' | 'stage' | 'progress' | 'message' | 'result' | 'error' | 'deploymentId' | 'approvalRequired' | 'approvedBy' | 'approvedAt' | 'startedAt' | 'finishedAt'>>): Promise<OperationRecord | null> {
      const map: Record<string, string> = {
        status: 'status', stage: 'stage', progress: 'progress', message: 'message', result: 'result',
        error: 'error', deploymentId: 'deployment_id', approvalRequired: 'approval_required',
        approvedBy: 'approved_by', approvedAt: 'approved_at', startedAt: 'started_at', finishedAt: 'finished_at',
      };
      const sets: string[] = [];
      const params: unknown[] = [];
      let i = 1;
      for (const [k, col] of Object.entries(map)) {
        const v = (patch as Record<string, unknown>)[k];
        if (v === undefined) continue;
        if (k === 'result' || k === 'error') { sets.push(`${col} = $${i++}::jsonb`); params.push(v === null ? null : JSON.stringify(v)); }
        else { sets.push(`${col} = $${i++}`); params.push(v); }
      }
      if (sets.length === 0) return this.findById(id);
      sets.push('updated_at = now()');
      params.push(id);
      const r = await pool.query(`UPDATE operations SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`, params);
      return r.rows[0] ? mapOp(r.rows[0]) : null;
    },
    async addEvent(input: { id: string; operationId: string; stage: string; status: string; progress: number; message?: string; data?: unknown }): Promise<OperationEventRecord> {
      const r = await pool.query(
        `INSERT INTO operation_events (id, operation_id, stage, status, progress, message, data) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb) RETURNING *`,
        [input.id, input.operationId, input.stage, input.status, input.progress, input.message ?? '', input.data === undefined ? null : JSON.stringify(input.data)],
      );
      return mapEvent(r.rows[0]!);
    },
    async listEvents(operationId: string): Promise<OperationEventRecord[]> {
      const r = await pool.query('SELECT * FROM operation_events WHERE operation_id = $1 ORDER BY created_at ASC', [operationId]);
      return r.rows.map(mapEvent);
    },
    async list(filter: { websiteId?: string; status?: string; kind?: string; limit?: number; offset?: number } = {}): Promise<{ items: OperationRecord[]; total: number }> {
      const where: string[] = [];
      const params: unknown[] = [];
      let i = 1;
      if (filter.websiteId) { where.push(`o.website_id = $${i++}`); params.push(filter.websiteId); }
      if (filter.status) { where.push(`o.status = $${i++}`); params.push(filter.status); }
      if (filter.kind) { where.push(`o.kind = $${i++}`); params.push(filter.kind); }
      const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const total = Number((await pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM operations o ${w}`, params)).rows[0]?.c ?? 0);
      const limit = Math.min(filter.limit ?? 50, 200);
      const offset = filter.offset ?? 0;
      const r = await pool.query(`SELECT o.*, w.name AS website_name FROM operations o LEFT JOIN websites w ON w.id = o.website_id ${w} ORDER BY o.created_at DESC LIMIT $${i++} OFFSET $${i++}`, [...params, limit, offset]);
      return { items: r.rows.map((row) => ({ ...mapOp(row), websiteName: (row.website_name as string | null) ?? null })) as Array<OperationRecord & { websiteName?: string | null }>, total };
    },
    async listRecent(limit = 8): Promise<Array<OperationRecord & { websiteName?: string | null }>> {
      const r = await pool.query(
        `SELECT o.*, w.name AS website_name FROM operations o LEFT JOIN websites w ON w.id = o.website_id ORDER BY o.created_at DESC LIMIT $1`,
        [limit],
      );
      return r.rows.map((row) => ({ ...mapOp(row), websiteName: (row.website_name as string | null) ?? null }));
    },
    async counts(): Promise<{ running: number; failedRecently: number; recentCount: number }> {
      const r = await pool.query<{ running: string; failed: string; recent: string }>(
        `SELECT count(*) FILTER (WHERE status IN ('queued','running'))::text AS running,
                count(*) FILTER (WHERE status = 'failed' AND created_at > now() - interval '24 hours')::text AS failed,
                count(*) FILTER (WHERE created_at > now() - interval '7 days')::text AS recent FROM operations`,
      );
      const row = r.rows[0]!;
      return { running: Number(row.running), failedRecently: Number(row.failed), recentCount: Number(row.recent) };
    },
    /** Operations left 'running' or 'queued' by a previous process (used for recovery on boot). */
    async findStale(olderThanSeconds = 0): Promise<OperationRecord[]> {
      const r = await pool.query(
        `SELECT * FROM operations WHERE status IN ('queued','running') AND updated_at < now() - ($1 || ' seconds')::interval`,
        [String(olderThanSeconds)],
      );
      return r.rows.map(mapOp);
    },
  };
}

export function auditRepo(pool: DbPool) {
  return {
    async log(input: { id: string; actorId?: string | null; actorEmail?: string | null; action: string; targetType?: string; targetId?: string; result?: string; correlationId?: string; metadata?: Record<string, unknown>; ip?: string }): Promise<void> {
      await pool.query(
        `INSERT INTO audit_events (id, actor_id, actor_email, action, target_type, target_id, result, correlation_id, metadata, ip)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)`,
        [input.id, input.actorId ?? null, input.actorEmail ?? null, input.action, input.targetType ?? '', input.targetId ?? '', input.result ?? 'ok', input.correlationId ?? '', JSON.stringify(input.metadata ?? {}), input.ip ?? null],
      );
    },
    async list(limit = 100): Promise<Array<Record<string, unknown>>> {
      const r = await pool.query('SELECT * FROM audit_events ORDER BY created_at DESC LIMIT $1', [limit]);
      return r.rows;
    },
  };
}

export function settingsRepo(pool: DbPool) {
  return {
    async get<T = unknown>(key: string): Promise<T | null> {
      const r = await pool.query<{ value: T }>('SELECT value FROM settings WHERE key = $1', [key]);
      return r.rows[0] ? r.rows[0].value : null;
    },
    async set(key: string, value: unknown, updatedBy?: string | null): Promise<void> {
      await pool.query(
        `INSERT INTO settings (key, value, updated_by) VALUES ($1, $2::jsonb, $3)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`,
        [key, JSON.stringify(value), updatedBy ?? null],
      );
    },
    async all(): Promise<Record<string, unknown>> {
      const r = await pool.query<{ key: string; value: unknown }>('SELECT key, value FROM settings');
      const out: Record<string, unknown> = {};
      for (const row of r.rows) out[row.key] = row.value;
      return out;
    },
  };
}

export interface DatabaseInstanceRecord {
  id: string;
  websiteId: string;
  dbName: string;
  roleName: string;
  schemaVersion: string;
  appliedMigrations: Array<{ id: string; appliedAt?: string }>;
  lifecycleState: string;
  lastMigrationAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function databasesRepo(pool: DbPool) {
  const map = (r: DbRow): DatabaseInstanceRecord => ({
    id: r.id as string,
    websiteId: r.website_id as string,
    dbName: r.db_name as string,
    roleName: r.role_name as string,
    schemaVersion: r.schema_version as string,
    appliedMigrations: (r.applied_migrations as DatabaseInstanceRecord['appliedMigrations']) ?? [],
    lifecycleState: r.lifecycle_state as string,
    lastMigrationAt: toIso(r.last_migration_at),
    createdAt: toIso(r.created_at)!,
    updatedAt: toIso(r.updated_at)!,
  });
  return {
    async findByWebsite(websiteId: string): Promise<DatabaseInstanceRecord | null> {
      const r = await pool.query('SELECT * FROM database_instances WHERE website_id = $1', [websiteId]);
      return r.rows[0] ? map(r.rows[0]) : null;
    },
    async upsert(input: { id: string; websiteId: string; dbName: string; roleName: string; lifecycleState: string }): Promise<DatabaseInstanceRecord> {
      const r = await pool.query(
        `INSERT INTO database_instances (id, website_id, db_name, role_name, lifecycle_state) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (website_id) DO UPDATE SET db_name = EXCLUDED.db_name, role_name = EXCLUDED.role_name, lifecycle_state = EXCLUDED.lifecycle_state, updated_at = now()
         RETURNING *`,
        [input.id, input.websiteId, input.dbName, input.roleName, input.lifecycleState],
      );
      return map(r.rows[0]!);
    },
    async update(websiteId: string, patch: { lifecycleState?: string; schemaVersion?: string; appliedMigrations?: DatabaseInstanceRecord['appliedMigrations'] }): Promise<void> {
      const sets: string[] = [];
      const params: unknown[] = [];
      let i = 1;
      if (patch.lifecycleState !== undefined) { sets.push(`lifecycle_state = $${i++}`); params.push(patch.lifecycleState); }
      if (patch.schemaVersion !== undefined) { sets.push(`schema_version = $${i++}`); params.push(patch.schemaVersion); }
      if (patch.appliedMigrations !== undefined) { sets.push(`applied_migrations = $${i++}::jsonb, last_migration_at = now()`); params.push(JSON.stringify(patch.appliedMigrations)); }
      if (sets.length === 0) return;
      sets.push('updated_at = now()');
      params.push(websiteId);
      await pool.query(`UPDATE database_instances SET ${sets.join(', ')} WHERE website_id = $${i}`, params);
    },
    async listAll(): Promise<DatabaseInstanceRecord[]> {
      const r = await pool.query('SELECT * FROM database_instances ORDER BY created_at DESC');
      return r.rows.map(map);
    },
  };
}

export interface PreviewRecord {
  id: string;
  websiteId: string;
  revisionId: string | null;
  operationId: string | null;
  containerRef: string | null;
  containerName: string | null;
  port: number | null;
  status: string;
  error: string | null;
  expiresAt: string;
  startedAt: string | null;
  stoppedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function previewsRepo(pool: DbPool) {
  const map = (r: DbRow): PreviewRecord => ({
    id: r.id as string,
    websiteId: r.website_id as string,
    revisionId: (r.revision_id as string | null) ?? null,
    operationId: (r.operation_id as string | null) ?? null,
    containerRef: (r.container_ref as string | null) ?? null,
    containerName: (r.container_name as string | null) ?? null,
    port: r.port === null || r.port === undefined ? null : Number(r.port),
    status: r.status as string,
    error: (r.error as string | null) ?? null,
    expiresAt: toIso(r.expires_at)!,
    startedAt: toIso(r.started_at),
    stoppedAt: toIso(r.stopped_at),
    createdAt: toIso(r.created_at)!,
    updatedAt: toIso(r.updated_at)!,
  });
  return {
    async create(input: { id: string; websiteId: string; revisionId?: string | null; operationId?: string | null; urlTokenHash: string; expiresAt: Date; status?: string }): Promise<PreviewRecord> {
      const r = await pool.query(
        `INSERT INTO previews (id, website_id, revision_id, operation_id, url_token_hash, expires_at, status) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [input.id, input.websiteId, input.revisionId ?? null, input.operationId ?? null, input.urlTokenHash, input.expiresAt, input.status ?? 'building'],
      );
      return map(r.rows[0]!);
    },
    async findById(id: string): Promise<PreviewRecord | null> {
      const r = await pool.query('SELECT * FROM previews WHERE id = $1', [id]);
      return r.rows[0] ? map(r.rows[0]) : null;
    },
    async findActiveForWebsite(websiteId: string): Promise<PreviewRecord | null> {
      const r = await pool.query(`SELECT * FROM previews WHERE website_id = $1 AND status IN ('building','starting','ready') ORDER BY created_at DESC LIMIT 1`, [websiteId]);
      return r.rows[0] ? map(r.rows[0]) : null;
    },
    /** Match a preview by id + sha256(token) where the preview is still live and not expired. */
    async findLiveByToken(id: string, tokenHash: string): Promise<PreviewRecord | null> {
      const r = await pool.query(`SELECT * FROM previews WHERE id = $1 AND url_token_hash = $2 AND status IN ('building','starting','ready') AND expires_at > now()`, [id, tokenHash]);
      return r.rows[0] ? map(r.rows[0]) : null;
    },
    async update(id: string, patch: Partial<Pick<PreviewRecord, 'status' | 'containerRef' | 'containerName' | 'port' | 'error' | 'startedAt' | 'stoppedAt' | 'revisionId' | 'operationId'>>): Promise<PreviewRecord | null> {
      const mapCols: Record<string, string> = { status: 'status', containerRef: 'container_ref', containerName: 'container_name', port: 'port', error: 'error', startedAt: 'started_at', stoppedAt: 'stopped_at', revisionId: 'revision_id', operationId: 'operation_id' };
      const sets: string[] = [];
      const params: unknown[] = [];
      let i = 1;
      for (const [k, col] of Object.entries(mapCols)) {
        const v = (patch as Record<string, unknown>)[k];
        if (v !== undefined) { sets.push(`${col} = $${i++}`); params.push(v); }
      }
      if (sets.length === 0) return this.findById(id);
      sets.push('updated_at = now()');
      params.push(id);
      const r = await pool.query(`UPDATE previews SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`, params);
      return r.rows[0] ? map(r.rows[0]) : null;
    },
    async listExpired(): Promise<PreviewRecord[]> {
      const r = await pool.query(`SELECT * FROM previews WHERE status IN ('building','starting','ready') AND expires_at < now()`);
      return r.rows.map(map);
    },
    async listForWebsite(websiteId: string): Promise<PreviewRecord[]> {
      const r = await pool.query('SELECT * FROM previews WHERE website_id = $1 ORDER BY created_at DESC', [websiteId]);
      return r.rows.map(map);
    },
  };
}

export function templateInstallsRepo(pool: DbPool) {
  return {
    async record(input: { id: string; templateId: string; templateVersion: string; websiteId: string; installedBy?: string | null }): Promise<void> {
      await pool.query('INSERT INTO template_installs (id, template_id, template_version, website_id, installed_by) VALUES ($1,$2,$3,$4,$5)', [input.id, input.templateId, input.templateVersion, input.websiteId, input.installedBy ?? null]);
    },
    async list(): Promise<Array<{ id: string; templateId: string; templateVersion: string; websiteId: string; createdAt: string }>> {
      const r = await pool.query('SELECT id, template_id, template_version, website_id, created_at FROM template_installs ORDER BY created_at DESC LIMIT 100');
      return r.rows.map((row) => ({ id: row.id as string, templateId: row.template_id as string, templateVersion: row.template_version as string, websiteId: row.website_id as string, createdAt: toIso(row.created_at)! }));
    },
  };
}
