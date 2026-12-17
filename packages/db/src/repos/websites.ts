import type { DbPool, DbRow } from '../types.js';
import type { Blueprint, BlueprintIssue, BlueprintInput } from '@webfactory/shared';

const toIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : null);

export interface WebsiteRecord {
  id: string;
  name: string;
  slug: string;
  type: string;
  description: string;
  ownerId: string;
  status: string;
  templateId: string | null;
  templateVersion: string | null;
  currentBlueprintVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface BlueprintVersionRecord {
  id: string;
  websiteId: string;
  version: number;
  blueprint: Blueprint;
  validationState: string;
  issues: BlueprintIssue[];
  note: string;
  createdBy: string | null;
  createdAt: string;
}

export interface RevisionRecord {
  id: string;
  websiteId: string;
  blueprintVersion: number;
  revisionNumber: number;
  sourceRef: string;
  imageRef: string | null;
  buildState: string;
  generatedManifest: Record<string, unknown>;
  packageLock: Array<{ name: string; kind: string; version: string; integrity?: string }>;
  buildLogs: string;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

const mapWebsite = (r: DbRow): WebsiteRecord => ({
  id: r.id as string,
  name: r.name as string,
  slug: r.slug as string,
  type: r.type as string,
  description: r.description as string,
  ownerId: r.owner_id as string,
  status: r.status as string,
  templateId: (r.template_id as string | null) ?? null,
  templateVersion: (r.template_version as string | null) ?? null,
  currentBlueprintVersion: Number(r.current_blueprint_version ?? 0),
  createdAt: toIso(r.created_at)!,
  updatedAt: toIso(r.updated_at)!,
});

const mapBlueprint = (r: DbRow): BlueprintVersionRecord => ({
  id: r.id as string,
  websiteId: r.website_id as string,
  version: Number(r.version),
  blueprint: r.blueprint_json as Blueprint,
  validationState: r.validation_state as string,
  issues: (r.issues as BlueprintIssue[]) ?? [],
  note: (r.note as string) ?? '',
  createdBy: (r.created_by as string | null) ?? null,
  createdAt: toIso(r.created_at)!,
});

const mapRevision = (r: DbRow): RevisionRecord => ({
  id: r.id as string,
  websiteId: r.website_id as string,
  blueprintVersion: Number(r.blueprint_version),
  revisionNumber: Number(r.revision_number),
  sourceRef: r.source_ref as string,
  imageRef: (r.image_ref as string | null) ?? null,
  buildState: r.build_state as string,
  generatedManifest: (r.generated_manifest as Record<string, unknown>) ?? {},
  packageLock: (r.package_lock as RevisionRecord['packageLock']) ?? [],
  buildLogs: (r.build_logs as string) ?? '',
  error: (r.error as string | null) ?? null,
  createdAt: toIso(r.created_at)!,
  updatedAt: toIso(r.updated_at)!,
});

export function websitesRepo(pool: DbPool) {
  return {
    async create(input: { id: string; name: string; slug: string; type: string; description?: string; ownerId: string; templateId?: string | null; templateVersion?: string | null }): Promise<WebsiteRecord> {
      const r = await pool.query(
        `INSERT INTO websites (id, name, slug, type, description, owner_id, template_id, template_version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [input.id, input.name, input.slug, input.type, input.description ?? '', input.ownerId, input.templateId ?? null, input.templateVersion ?? null],
      );
      return mapWebsite(r.rows[0]!);
    },
    async findById(id: string): Promise<WebsiteRecord | null> {
      const r = await pool.query('SELECT * FROM websites WHERE id = $1', [id]);
      return r.rows[0] ? mapWebsite(r.rows[0]) : null;
    },
    async findBySlug(slug: string): Promise<WebsiteRecord | null> {
      const r = await pool.query('SELECT * FROM websites WHERE slug = $1', [slug]);
      return r.rows[0] ? mapWebsite(r.rows[0]) : null;
    },
    async list(filter: { ownerId?: string; status?: string; q?: string; limit?: number; offset?: number } = {}): Promise<{ items: WebsiteRecord[]; total: number }> {
      const where: string[] = [];
      const params: unknown[] = [];
      let i = 1;
      if (filter.ownerId) { where.push(`owner_id = $${i++}`); params.push(filter.ownerId); }
      if (filter.status) { where.push(`status = $${i++}`); params.push(filter.status); }
      if (filter.q) { where.push(`(name ILIKE $${i} OR slug ILIKE $${i} OR description ILIKE $${i})`); params.push(`%${filter.q}%`); i++; }
      const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const total = Number((await pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM websites ${w}`, params)).rows[0]?.c ?? 0);
      const limit = Math.min(filter.limit ?? 50, 200);
      const offset = filter.offset ?? 0;
      const r = await pool.query(`SELECT * FROM websites ${w} ORDER BY updated_at DESC LIMIT $${i++} OFFSET $${i++}`, [...params, limit, offset]);
      return { items: r.rows.map(mapWebsite), total };
    },
    async listAllOwnedOrMember(userId: string): Promise<WebsiteRecord[]> {
      const r = await pool.query(
        `SELECT DISTINCT w.* FROM websites w LEFT JOIN website_memberships m ON m.website_id = w.id
         WHERE w.owner_id = $1 OR m.user_id = $1 ORDER BY w.updated_at DESC`,
        [userId],
      );
      return r.rows.map(mapWebsite);
    },
    async update(id: string, patch: { name?: string; description?: string; status?: string; type?: string; templateId?: string | null; templateVersion?: string | null; currentBlueprintVersion?: number }): Promise<WebsiteRecord | null> {
      const sets: string[] = [];
      const params: unknown[] = [];
      let i = 1;
      const set = (col: string, v: unknown) => { sets.push(`${col} = $${i++}`); params.push(v); };
      if (patch.name !== undefined) set('name', patch.name);
      if (patch.description !== undefined) set('description', patch.description);
      if (patch.status !== undefined) set('status', patch.status);
      if (patch.type !== undefined) set('type', patch.type);
      if (patch.templateId !== undefined) set('template_id', patch.templateId);
      if (patch.templateVersion !== undefined) set('template_version', patch.templateVersion);
      if (patch.currentBlueprintVersion !== undefined) set('current_blueprint_version', patch.currentBlueprintVersion);
      if (sets.length === 0) return this.findById(id);
      sets.push('updated_at = now()');
      params.push(id);
      const r = await pool.query(`UPDATE websites SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`, params);
      return r.rows[0] ? mapWebsite(r.rows[0]) : null;
    },
    async delete(id: string): Promise<boolean> {
      const r = await pool.query('DELETE FROM websites WHERE id = $1', [id]);
      return (r.rowCount ?? 0) > 0;
    },
    async countsByStatus(): Promise<Record<string, number>> {
      const r = await pool.query<{ status: string; c: string }>('SELECT status, count(*)::text AS c FROM websites GROUP BY status');
      const out: Record<string, number> = {};
      for (const row of r.rows) out[row.status] = Number(row.c);
      return out;
    },
    async count(): Promise<number> {
      return Number((await pool.query<{ c: string }>('SELECT count(*)::text AS c FROM websites')).rows[0]?.c ?? 0);
    },
  };
}

export function blueprintsRepo(pool: DbPool) {
  return {
    /** Insert a new blueprint version atomically (next version number) and update websites.current_blueprint_version. */
    async createVersion(input: { id: string; websiteId: string; blueprint: BlueprintInput | Blueprint; validationState: string; issues?: BlueprintIssue[]; note?: string; createdBy?: string | null }): Promise<BlueprintVersionRecord> {
      const r = await pool.query(
        `WITH next AS (SELECT COALESCE(MAX(version), 0) + 1 AS v FROM blueprint_versions WHERE website_id = $2)
         INSERT INTO blueprint_versions (id, website_id, version, blueprint_json, validation_state, issues, note, created_by)
         SELECT $1, $2, next.v, $3::jsonb, $4, $5::jsonb, $6, $7 FROM next
         RETURNING *`,
        [input.id, input.websiteId, JSON.stringify(input.blueprint), input.validationState, JSON.stringify(input.issues ?? []), input.note ?? '', input.createdBy ?? null],
      );
      const rec = mapBlueprint(r.rows[0]!);
      await pool.query('UPDATE websites SET current_blueprint_version = $2, updated_at = now() WHERE id = $1 AND current_blueprint_version < $2', [input.websiteId, rec.version]);
      return rec;
    },
    async latest(websiteId: string): Promise<BlueprintVersionRecord | null> {
      const r = await pool.query('SELECT * FROM blueprint_versions WHERE website_id = $1 ORDER BY version DESC LIMIT 1', [websiteId]);
      return r.rows[0] ? mapBlueprint(r.rows[0]) : null;
    },
    async findByVersion(websiteId: string, version: number): Promise<BlueprintVersionRecord | null> {
      const r = await pool.query('SELECT * FROM blueprint_versions WHERE website_id = $1 AND version = $2', [websiteId, version]);
      return r.rows[0] ? mapBlueprint(r.rows[0]) : null;
    },
    async list(websiteId: string): Promise<BlueprintVersionRecord[]> {
      const r = await pool.query('SELECT * FROM blueprint_versions WHERE website_id = $1 ORDER BY version DESC', [websiteId]);
      return r.rows.map(mapBlueprint);
    },
    async setValidation(id: string, state: string, issues: BlueprintIssue[]): Promise<void> {
      await pool.query('UPDATE blueprint_versions SET validation_state = $2, issues = $3::jsonb WHERE id = $1', [id, state, JSON.stringify(issues)]);
    },
  };
}

export function revisionsRepo(pool: DbPool) {
  return {
    async create(input: { id: string; websiteId: string; blueprintVersion: number; sourceRef: string; generatedManifest?: Record<string, unknown>; packageLock?: RevisionRecord['packageLock'] }): Promise<RevisionRecord> {
      const r = await pool.query(
        `WITH next AS (SELECT COALESCE(MAX(revision_number), 0) + 1 AS n FROM revisions WHERE website_id = $2)
         INSERT INTO revisions (id, website_id, blueprint_version, revision_number, source_ref, generated_manifest, package_lock, build_state)
         SELECT $1, $2, $3, next.n, $4, $5::jsonb, $6::jsonb, 'generated' FROM next
         RETURNING *`,
        [input.id, input.websiteId, input.blueprintVersion, input.sourceRef, JSON.stringify(input.generatedManifest ?? {}), JSON.stringify(input.packageLock ?? [])],
      );
      return mapRevision(r.rows[0]!);
    },
    async findById(id: string): Promise<RevisionRecord | null> {
      const r = await pool.query('SELECT * FROM revisions WHERE id = $1', [id]);
      return r.rows[0] ? mapRevision(r.rows[0]) : null;
    },
    async latest(websiteId: string): Promise<RevisionRecord | null> {
      const r = await pool.query('SELECT * FROM revisions WHERE website_id = $1 ORDER BY revision_number DESC LIMIT 1', [websiteId]);
      return r.rows[0] ? mapRevision(r.rows[0]) : null;
    },
    async list(websiteId: string): Promise<RevisionRecord[]> {
      const r = await pool.query('SELECT * FROM revisions WHERE website_id = $1 ORDER BY revision_number DESC', [websiteId]);
      return r.rows.map(mapRevision);
    },
    async update(id: string, patch: { buildState?: string; imageRef?: string | null; buildLogs?: string; error?: string | null; generatedManifest?: Record<string, unknown>; sourceRef?: string }): Promise<RevisionRecord | null> {
      const sets: string[] = [];
      const params: unknown[] = [];
      let i = 1;
      if (patch.sourceRef !== undefined) { sets.push(`source_ref = $${i++}`); params.push(patch.sourceRef); }
      if (patch.buildState !== undefined) { sets.push(`build_state = $${i++}`); params.push(patch.buildState); }
      if (patch.imageRef !== undefined) { sets.push(`image_ref = $${i++}`); params.push(patch.imageRef); }
      if (patch.buildLogs !== undefined) { sets.push(`build_logs = $${i++}`); params.push(patch.buildLogs); }
      if (patch.error !== undefined) { sets.push(`error = $${i++}`); params.push(patch.error); }
      if (patch.generatedManifest !== undefined) { sets.push(`generated_manifest = $${i++}::jsonb`); params.push(JSON.stringify(patch.generatedManifest)); }
      if (sets.length === 0) return this.findById(id);
      sets.push('updated_at = now()');
      params.push(id);
      const r = await pool.query(`UPDATE revisions SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`, params);
      return r.rows[0] ? mapRevision(r.rows[0]) : null;
    },
  };
}
