import {
  AppError, newId, slugify, conflict, notFound, validationError,
  type Blueprint, type BlueprintInput, type BlueprintIssue, type Permission, type Principal, type WebsiteType,
} from '@webfactory/shared';
import type { DbPool, PlatformConfig } from '@webfactory/db';
import {
  blueprintsRepo, databasesRepo, deploymentsRepo, getPlatformPool, loadConfig, previewsRepo, revisionsRepo,
  routesRepo, settingsRepo, templateInstallsRepo, usersRepo, websitesRepo, auditRepo,
  type BlueprintVersionRecord, type WebsiteRecord,
} from '@webfactory/db';
import { authService } from '@webfactory/auth';
import { applyTemplate, createBlueprint, diffBlueprints, patchBlueprint, resolveBlueprint, TEMPLATES, validateBlueprint } from '@webfactory/blueprint';
import { operationsService, auditService } from './operations.js';
import { portsService, siteDbService } from './ports.js';
import { pipelineService } from './pipeline.js';
import { cloudflareService, normalizeHostname } from './cloudflare.js';
import { createAIProvider, type AIProvider } from './ai.js';
import { signPreviewToken, verifyPreviewToken } from './pipeline.js';

export interface PlatformDeps {
  config?: PlatformConfig;
  pool?: DbPool;
  ai?: AIProvider;
}

export interface CreateWebsiteInput {
  intent?: string;
  name?: string;
  slug?: string;
  type?: WebsiteType;
  templateId?: string;
  hostname?: string | null;
  blueprint?: BlueprintInput;
  description?: string;
}

export type Platform = ReturnType<typeof createPlatform>;

/**
 * Composes the whole control plane: repositories, auth, ports, pipeline, cloudflare, AI.
 * Both the HTTP API and the MCP server are thin adapters over this object.
 */
export function createPlatform(deps: PlatformDeps = {}) {
  const config = deps.config ?? loadConfig();
  const pool = deps.pool ?? getPlatformPool(config);
  const auth = authService({ pool });
  const operations = operationsService(pool);
  const audit = auditService(pool);
  const ports = portsService({ pool, config });
  const pipeline = pipelineService({ pool, config, ports, operations });
  const cloudflare = cloudflareService({ pool, config });
  const ai = deps.ai ?? createAIProvider(config.ai);
  const websites = websitesRepo(pool);
  const blueprints = blueprintsRepo(pool);
  const revisions = revisionsRepo(pool);
  const deployments = deploymentsRepo(pool);
  const previews = previewsRepo(pool);
  const routes = routesRepo(pool);
  const settings = settingsRepo(pool);
  const templates = templateInstallsRepo(pool);
  const users = usersRepo(pool);
  const databases = databasesRepo(pool);
  const sitedb = siteDbService({ pool, provisionPool: pool, config });

  // ── website creation ──────────────────────────────────────────────────────
  async function uniqueSlug(base: string): Promise<string> {
    let slug = slugify(base);
    if (slug.length < 3) slug = `${slug}-site`;
    let candidate = slug;
    let n = 1;
    while (await websites.findBySlug(candidate)) { n += 1; candidate = `${slug}-${n}`; }
    return candidate;
  }

  /** Create a website record + initial blueprint version (validated, normalized). */
  async function createWebsite(input: CreateWebsiteInput, actor: Principal | null): Promise<{ website: WebsiteRecord; blueprint: BlueprintVersionRecord; templateId: string | null; templateVersion: string | null }> {
    let bpInput: BlueprintInput;
    let templateId: string | null = null;
    let templateVersion: string | null = null;
    let warnings: string[] = [];

    if (input.blueprint) {
      bpInput = input.blueprint;
      if (input.name) bpInput = { ...bpInput, project: { ...bpInput.project, name: input.name } };
    } else {
      const intent = input.intent?.trim() || `Create a ${input.type ?? 'corporate'} website${input.name ? ` called ${input.name}` : ''}`;
      const interpreted = await ai.interpret({ intent, name: input.name, slug: input.slug, hostname: input.hostname, templateId: input.templateId, type: input.type });
      bpInput = interpreted.blueprint;
      templateId = interpreted.template.id;
      templateVersion = interpreted.template.version;
      warnings = interpreted.warnings;
    }

    // Ensure slug uniqueness on the website record; blueprint keeps the requested slug.
    const requestedSlug = (bpInput.project?.slug as string | undefined) ?? slugify(input.slug ?? input.name ?? bpInput.project?.name ?? 'site');
    const slug = await uniqueSlug(requestedSlug);
    if (bpInput.project) bpInput = { ...bpInput, project: { ...bpInput.project, slug: bpInput.project.slug || slug } };

    // Validate before persisting (surface structured issues).
    const normalized = (await import('@webfactory/blueprint')).normalizeBlueprint(bpInput);
    const validation = validateBlueprint(normalized);
    if (!validation.valid || !validation.blueprint) {
      throw new AppError('BLUEPRINT_INVALID', `Blueprint validation failed: ${validation.issues.filter((i) => i.severity === 'error').slice(0, 5).map((i) => i.message).join('; ')}`, 422, { issues: validation.issues });
    }
    const bp = validation.blueprint;

    // Hostname uniqueness check at creation time (if provided)
    if (bp.domain.hostname) {
      const hn = normalizeHostname(bp.domain.hostname);
      const existing = await routes.findByHostname(hn);
      if (existing && existing.state !== 'inactive' && existing.state !== 'failed') throw new AppError('HOSTNAME_TAKEN', `Hostname '${hn}' is already in use`, 409);
      bp.domain.hostname = hn;
      bp.deployment.hostname = hn;
    }

    const website = await websites.create({
      id: newId('website'), name: bp.project.name, slug, type: bp.project.type,
      description: bp.project.description || bp.project.tagline || '', ownerId: actor?.userId ?? 'system',
      templateId, templateVersion,
    });
    // Platform staff / creators are implicitly owners; record an explicit membership too.
    if (actor?.userId) await pool.query(`INSERT INTO website_memberships (website_id, user_id, role) VALUES ($1, $2, 'website_owner') ON CONFLICT DO NOTHING`, [website.id, actor.userId]);
    const bpVersion = await blueprints.createVersion({ id: newId('blueprint'), websiteId: website.id, blueprint: bp, validationState: 'valid', issues: validation.issues, note: 'Initial blueprint', createdBy: actor?.userId ?? null });
    if (templateId && templateVersion) await templates.record({ id: newId('template'), templateId, templateVersion, websiteId: website.id, installedBy: actor?.userId ?? null });
    await websites.update(website.id, { status: 'blueprint_validated' });
    if (input.hostname) {
      // Persist the requested hostname as a pending route (publishing is a separate explicit operation).
      const current = validation.blueprint;
      await cloudflare.request({ websiteId: website.id, deploymentId: '', hostname: current.domain.hostname!, port: 0, approveNow: false }).catch(() => undefined);
    }
    const updated = (await websites.findById(website.id))!;
    return { website: updated, blueprint: bpVersion, templateId, templateVersion };
  }

  /** Validate an arbitrary blueprint payload (or a stored version) and return issues + resolved plan summary. */
  async function validateBlueprintFor(websiteId: string, payload?: unknown, version?: number): Promise<{ valid: boolean; issues: BlueprintIssue[]; plan?: { modules: string[]; schemas: string[]; components: string[]; adminResources: string[] } }> {
    let input: unknown = payload;
    if (input === undefined) {
      const rec = version ? await blueprints.findByVersion(websiteId, version) : await blueprints.latest(websiteId);
      if (!rec) throw notFound('Blueprint', websiteId);
      input = rec.blueprint;
    }
    const result = validateBlueprint(input);
    if (!result.blueprint) return { valid: false, issues: result.issues };
    const plan = resolveBlueprint(result.blueprint);
    return { valid: result.valid && !plan.warnings.some((w) => w.severity === 'error'), issues: [...result.issues, ...plan.warnings], plan: { modules: plan.modules.map((m) => `${m.name}@${m.version}`), schemas: plan.schemas.map((s) => `${s.name}@${s.version}`), components: plan.components.map((c) => c.name), adminResources: plan.adminResources.map((r) => r.resource) } };
  }

  /** Create a new blueprint version from a patch; returns the new record. Refuses if the result is invalid. */
  async function updateBlueprint(websiteId: string, patch: Partial<BlueprintInput> | { fromTemplate: string; overrides?: Partial<BlueprintInput> }, actor: Principal | null, note = ''): Promise<{ record: BlueprintVersionRecord; changes: string[]; issues: BlueprintIssue[] }> {
    const website = await websites.findById(websiteId);
    if (!website) throw notFound('Website', websiteId);
    const latest = await blueprints.latest(websiteId);
    if (!latest) throw notFound('Blueprint', websiteId);

    let next: BlueprintInput;
    if ('fromTemplate' in patch && patch.fromTemplate) {
      const tpl = TEMPLATES.find((t) => t.id === patch.fromTemplate);
      if (!tpl) throw validationError(`Template '${patch.fromTemplate}' was not found`);
      next = applyTemplate(tpl, { name: website.name, slug: website.slug, ...(patch.overrides ?? {}) });
      await templates.record({ id: newId('template'), templateId: tpl.id, templateVersion: tpl.version, websiteId, installedBy: actor?.userId ?? null });
    } else {
      next = patchBlueprint(latest.blueprint, patch as Partial<BlueprintInput>);
    }
    // Never allow the blueprint slug to diverge from the website slug.
    if (next.project) next = { ...next, project: { ...next.project, slug: website.slug } };
    const normalized = (await import('@webfactory/blueprint')).normalizeBlueprint(next);
    const validation = validateBlueprint(normalized);
    if (!validation.valid || !validation.blueprint) {
      throw new AppError('BLUEPRINT_INVALID', `Blueprint update is invalid: ${validation.issues.filter((i) => i.severity === 'error').slice(0, 5).map((i) => i.message).join('; ')}`, 422, { issues: validation.issues });
    }
    const bp = validation.blueprint;
    if (bp.domain.hostname) {
      const existing = await routes.findByHostname(bp.domain.hostname);
      if (existing && existing.websiteId !== websiteId && existing.state !== 'inactive' && existing.state !== 'failed') throw new AppError('HOSTNAME_TAKEN', `Hostname '${bp.domain.hostname}' is already in use`, 409);
    } else {
      // if domain removed, make sure not silently leaving hostname in deployment
      bp.deployment.hostname = null;
    }
    const record = await blueprints.createVersion({ id: newId('blueprint'), websiteId, blueprint: bp, validationState: 'valid', issues: validation.issues, note, createdBy: actor?.userId ?? null });
    await websites.update(websiteId, { status: website.status === 'draft' ? 'blueprint_validated' : website.status, name: bp.project.name, description: bp.project.description || bp.project.tagline || website.description });
    const changes = diffBlueprints(latest.blueprint, bp);
    return { record, changes, issues: validation.issues };
  }

  /** Full website runtime summary for `website_status` / dashboard. */
  async function websiteStatus(websiteId: string) {
    const website = await websites.findById(websiteId);
    if (!website) throw notFound('Website', websiteId);
    const [latestBp, latestRev, activeDep, allDeps, activeRoutes, preview, db, history] = await Promise.all([
      blueprints.latest(websiteId),
      revisions.latest(websiteId),
      deployments.activeForWebsite(websiteId),
      deployments.listForWebsite(websiteId),
      routes.listForWebsite(websiteId),
      previews.findActiveForWebsite(websiteId),
      databases.findByWebsite(websiteId),
      operations.list({ websiteId, limit: 10 }),
    ]);
    const publicRoute = activeRoutes.find((r) => r.state === 'active') ?? activeRoutes[0] ?? null;
    return {
      website,
      blueprintVersion: latestBp?.version ?? null,
      blueprintSummary: latestBp ? { pages: latestBp.blueprint.pages.map((p) => p.path), modules: latestBp.blueprint.modules.map((m) => m.name), design: { theme: latestBp.blueprint.design.theme, colors: latestBp.blueprint.design.colors } } : null,
      revision: latestRev ? { id: latestRev.id, number: latestRev.revisionNumber, buildState: latestRev.buildState, blueprintVersion: latestRev.blueprintVersion } : null,
      deployment: activeDep ? { id: activeDep.id, status: activeDep.status, health: activeDep.healthState, port: activeDep.port, container: activeDep.containerName, revisionId: activeDep.revisionId, startedAt: activeDep.startedAt } : null,
      deploymentHistory: allDeps.slice(0, 5).map((d) => ({ id: d.id, status: d.status, health: d.healthState, port: d.port, revisionId: d.revisionId, createdAt: d.createdAt })),
      routes: activeRoutes.map((r) => ({ id: r.id, hostname: r.hostname, state: r.state, port: r.port, url: r.state === 'active' ? `https://${r.hostname}` : null })),
      publicUrl: publicRoute?.state === 'active' ? `https://${publicRoute.hostname}` : null,
      localUrl: activeDep?.port ? `http://localhost:${activeDep.port}` : null,
      preview: preview ? { id: preview.id, status: preview.status, revisionId: preview.revisionId, expiresAt: preview.expiresAt, port: preview.port } : null,
      database: db ? { dbName: db.dbName, lifecycleState: db.lifecycleState, schemaVersion: db.schemaVersion } : null,
      recentOperations: history.items.slice(0, 5).map((o) => ({ id: o.id, kind: o.kind, status: o.status, stage: o.stage, createdAt: o.createdAt })),
    };
  }

  /** Mint a preview gateway URL (token embedded) for the dashboard to embed. */
  function previewUrl(previewId: string, websiteId: string, expiresAt: string): string {
    const token = signPreviewToken(config.sessionSecret, previewId, websiteId, new Date(expiresAt).getTime());
    return `/preview/${previewId}/${token}/`;
  }

  /** Dashboard aggregate stats — all real counts from the database. */
  async function dashboardStats() {
    const [siteCounts, depCounts, opCounts, portUtil, routeCounts, recentSites, recentOps] = await Promise.all([
      websites.countsByStatus(), deployments.counts(), operations.counts(), ports.utilization(), routes.counts(),
      websites.list({ limit: 6 }), operations.listRecent(8),
    ]);
    const total = Object.values(siteCounts).reduce((a, b) => a + b, 0);
    const statusCount = (s: string) => siteCounts[s] ?? 0;
    return {
      websites: { total, healthy: statusCount('healthy') + statusCount('published'), published: statusCount('published'), draft: statusCount('draft') + statusCount('blueprint_validated'), failed: statusCount('failed') },
      deployments: depCounts,
      operations: opCounts,
      ports: portUtil,
      routes: routeCounts,
      recentWebsites: recentSites.items.map((w) => ({ id: w.id, name: w.name, slug: w.slug, status: w.status, type: w.type, updatedAt: w.updatedAt, port: null as number | null, hostname: null as string | null })),
      recentOperations: recentOps.map((o) => ({ id: o.id, kind: o.kind, status: o.status, stage: o.stage, progress: o.progress, websiteId: o.websiteId, websiteName: o.websiteName ?? null, createdAt: o.createdAt, finishedAt: o.finishedAt })),
      counts: { templates: TEMPLATES.length, components: (await import('@webfactory/registry-components')).COMPONENT_MANIFESTS.length, modules: (await import('@webfactory/registry-modules')).MODULE_MANIFESTS.length, schemas: (await import('@webfactory/registry-schemas')).SCHEMA_PACKAGES.length },
    };
  }

  return {
    config, pool, auth, operations, audit, ports, pipeline, cloudflare, ai,
    websites, blueprints, revisions, deployments, previews, routes, settings, templates, users, databases, sitedb,
    createWebsite, validateBlueprintFor, updateBlueprint, websiteStatus, previewUrl, dashboardStats,
    resolveBlueprint, TEMPLATES,
    // re-exports for adapters
    signPreviewToken, verifyPreviewToken,
  };
}

// helper used by API/MCP error handling
export function toPublicError(e: unknown): { status: number; code: string; message: string; details?: unknown } {
  if (e instanceof AppError) return { status: e.status, code: e.code, message: e.message, details: e.details };
  const err = e as { code?: string; status?: number; message?: string };
  if (err?.code === 'PORT_EXHAUSTED') return { status: 503, code: 'PORT_EXHAUSTED', message: err.message ?? 'Port range exhausted' };
  return { status: 500, code: 'INTERNAL_ERROR', message: 'Unexpected internal error' };
}

export type { Permission };
export { TEMPLATES, applyTemplate };
