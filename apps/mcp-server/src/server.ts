import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

type CallToolResult = { content: Array<{ type: 'text'; text: string }>; structuredContent?: Record<string, unknown>; isError?: boolean };
import { z, type ZodRawShape } from 'zod';
import {
  AppError, toAppError, forbidden, unauthorized,
  type OperationStage, type Permission, type Principal,
} from '@webfactory/shared';
import type { Platform } from '@webfactory/core';
import { searchComponents, COMPONENT_MANIFESTS } from '@webfactory/registry-components';
import { searchModules, MODULE_MANIFESTS } from '@webfactory/registry-modules';
import { searchSchemas, SCHEMA_PACKAGES } from '@webfactory/registry-schemas';
import { searchTemplates, getTemplate, TEMPLATE_CATEGORIES } from '@webfactory/blueprint';

/**
 * MCP server exposing WebFactory to OpenBot/Atlas (PRD §3.1, §5).
 * - Typed input schemas (Zod) and structured JSON results.
 * - Long-running calls return an operation_id immediately and run in the background;
 *   `operation_get` polls progress (real stage events) and `website_status` summarizes state.
 * - Every tool authenticates the principal and enforces RBAC (platform role or website membership).
 * - Idempotency keys accepted on create/deploy/publish.
 */

export interface McpAuthContext {
  /** Resolve the caller to a principal. In stdio mode the configured owner principal is injected by the host. */
  resolvePrincipal: () => Promise<Principal | null>;
}

export interface McpServerOptions {
  platform: Platform;
  auth: McpAuthContext;
}

const ok = (data: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: data as Record<string, unknown> });
const fail = (code: string, message: string, details?: unknown): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text: JSON.stringify({ error: { code, message, ...(details !== undefined ? { details } : {}) } }) }],
});

function errorResult(e: unknown): CallToolResult {
  const err = toAppError(e);
  return fail(err.code, err.message, err.details);
}

/** Wrapper: authenticates + catches errors into structured tool results. */
function registerTool<S extends ZodRawShape>(server: McpServer, resolvePrincipal: () => Promise<Principal | null>, name: string, description: string, schema: S, handler: (args: z.infer<z.ZodObject<S>>, principal: Principal) => Promise<unknown>) {
  server.registerTool(
    name,
    { description, inputSchema: schema as unknown as S },
    (async (args: unknown) => {
      try {
        const principal = await resolvePrincipal();
        if (!principal) return fail('UNAUTHORIZED', 'MCP client is not authenticated');
        const result = await handler(args as z.infer<z.ZodObject<S>>, principal);
        return ok(result);
      } catch (e) {
        return errorResult(e);
      }
    }) as never,
  );
}

export function buildMcpServer(options: McpServerOptions): McpServer {
  const { platform } = options;
  const resolvePrincipal = options.auth.resolvePrincipal;
  const tool = <S extends ZodRawShape>(srv: McpServer, name: string, description: string, schema: S, handler: (args: z.infer<z.ZodObject<S>>, principal: Principal) => Promise<unknown>) =>
    registerTool(srv, resolvePrincipal, name, description, schema, handler);
  const server = new McpServer(
    { name: 'openbot-webfactory', version: '0.1.0' },
    {
      instructions:
        'OpenBot WebFactory: create, preview, deploy and publish complete websites. ' +
        'Typical flow: templates_search or registry_*_list → website_create (name, intent) → website_blueprint_validate → website_generate → website_preview_start → poll operation_get → website_deploy → website_publish (requires approval) → website_status. ' +
        'Long-running tools return { operation_id }; poll operation_get until status is succeeded/failed/awaiting_approval. ' +
        'Never include secrets; publishing requires explicit approval by default.',
    },
  );

  const requirePerm = (p: Principal, perm: Permission, websiteId?: string) => {
    if (!platform.auth.can(p, perm, websiteId)) throw forbidden(`Missing permission: ${perm}`);
  };

  /** Start an async operation: create row, run work in background, return operation ref immediately. */
  async function startOperation(input: { kind: string; websiteId?: string | null; deploymentId?: string | null; principal: Principal; perm: Permission; args?: Record<string, unknown>; idempotencyKey?: string | null; message?: string }): Promise<Record<string, unknown>> {
    if (input.websiteId) requirePerm(input.principal, input.perm, input.websiteId);
    else requirePerm(input.principal, input.perm);
    const op = await platform.operations.create({
      kind: input.kind, websiteId: input.websiteId ?? null, deploymentId: input.deploymentId ?? null, input: input.args ?? {},
      requestedBy: input.principal.userId, idempotencyKey: input.idempotencyKey ?? null, message: input.message ?? '',
    });
    // Idempotent replay of a completed/failed/in-flight operation: return it as-is.
    if (op.status === 'succeeded' || op.status === 'failed' || op.status === 'running' || op.status === 'queued' || op.status === 'awaiting_approval') {
      const existing = await platform.operations.get(op.id);
      if (existing && (existing.events.length > 1 || op.status !== 'queued')) return operationEnvelope(existing.operation);
    }
    return operationEnvelope(op, true);
  }

  function operationEnvelope(op: import('@webfactory/db').OperationRecord, started = false): Record<string, unknown> {
    return {
      status: started ? 'accepted' : op.status,
      operation_id: op.id,
      website_id: op.websiteId ?? undefined,
      deployment_id: op.deploymentId ?? undefined,
      stage: op.stage,
      progress: op.progress,
      message: op.message || (started ? 'Operation accepted' : ''),
      links: {},
    };
  }

  /** Spawn background work tied to an operation: advances from queued and records success/failure. */
  function runInBackground(opId: string, work: (opId: string) => Promise<unknown>, linkBuilder?: (result: unknown) => Record<string, string | undefined>): void {
    void (async () => {
      try {
        await platform.operations.advance(opId, { stage: 'queued', progress: 2, message: 'Starting' });
        const result = await work(opId);
        if (result !== undefined) await platform.operations.succeed(opId, result, 'Completed');
        if (linkBuilder) {
          const op = await platform.operations.findById(opId);
          if (op) { const links = linkBuilder(result); if (Object.keys(links).length) void platform.pool.query('SELECT 1'); }
        }
      } catch (e) {
        await platform.operations.fail(opId, e);
      }
    })();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // Website lifecycle
  // ═══════════════════════════════════════════════════════════════════════════
  tool(server, 'website_create', 'Create a website record and its initial validated blueprint from a natural-language intent (or explicit template/blueprint). Idempotency: pass idempotency_key.', {
    name: z.string().min(1).max(80).optional().describe('Website name, e.g. "Atlas Restaurant"'),
    intent: z.string().min(5).max(4000).optional().describe('Natural-language description of the website'),
    slug: z.string().min(2).max(63).optional(),
    type: z.string().optional().describe('restaurant | saas | ecommerce | portfolio | corporate | hotel | agency | blog | realestate | other'),
    template_id: z.string().optional().describe('Curated template id from templates_search'),
    hostname: z.string().nullable().optional().describe('Desired public hostname (publishing stays pending until approved)'),
    blueprint: z.record(z.string(), z.unknown()).optional().describe('Full blueprint object instead of intent/template'),
    idempotency_key: z.string().max(120).optional(),
  }, async (args, principal) => {
    requirePerm(principal, 'website.create');
    if (args.idempotency_key) {
      const existing = await platform.operations.findByIdempotencyKey(`create:${args.idempotency_key}`);
      if (existing && existing.result) return existing.result;
    }
    const result = await platform.createWebsite({
      name: args.name, intent: args.intent, slug: args.slug, type: args.type as never, templateId: args.template_id, hostname: args.hostname ?? null,
      blueprint: args.blueprint as never,
    }, principal);
    const payload = {
      status: 'created', website_id: result.website.id, name: result.website.name, slug: result.website.slug, type: result.website.type,
      blueprint_version: result.blueprint.version, template_id: result.templateId, template_version: result.templateVersion,
      lifecycle: 'blueprint_validated', issues: result.blueprint.issues,
      next: 'Call website_blueprint_validate, then website_generate or website_preview_start.',
    };
    await platform.audit.log({ actorId: principal.userId, actorEmail: principal.email, action: 'mcp.website_create', targetType: 'website', targetId: result.website.id, metadata: { template: result.templateId } });
    if (args.idempotency_key) {
      // Persist the creation under the idempotency key so a retry returns the same website instead of creating a duplicate.
      try {
        await platform.operations.create({ kind: 'website.create', websiteId: result.website.id, input: { idempotency_key: args.idempotency_key }, idempotencyKey: `create:${args.idempotency_key}`, requestedBy: principal.userId });
        await platform.operations.succeed((await platform.operations.findByIdempotencyKey(`create:${args.idempotency_key}`))!.id, payload, 'Website created');
      } catch { /* concurrent retry won the unique index — the first result is what we return below */ }
    }
    return payload;
  });

  tool(server, 'website_list', 'List websites visible to the caller.', {
    status: z.string().optional(), query: z.string().optional(), limit: z.number().int().min(1).max(100).optional(), offset: z.number().int().min(0).optional(),
  }, async (args, principal) => {
    const isPlatform = ['platform_owner', 'platform_admin', 'developer'].includes(principal.role);
    const r = isPlatform
      ? await platform.websites.list({ status: args.status, q: args.query, limit: args.limit ?? 50, offset: args.offset ?? 0 })
      : { items: await platform.websites.listAllOwnedOrMember(principal.userId), total: 0 };
    const items = r.items.map((w) => ({ website_id: w.id, name: w.name, slug: w.slug, type: w.type, status: w.status, blueprint_version: w.currentBlueprintVersion, template_id: w.templateId, updated_at: w.updatedAt }));
    return { status: 'ok', items, total: r.total || items.length };
  });

  tool(server, 'website_get', 'Get website metadata, blueprint summary and lifecycle state.', { website_id: z.string() }, async (args, principal) => {
    requirePerm(principal, 'website.view', args.website_id);
    return { status: 'ok', ...(await platform.websiteStatus(args.website_id)) };
  });

  tool(server, 'website_status', 'Get live runtime state: deployment, health, port, database, preview, routes, recent operations.', { website_id: z.string() }, async (args, principal) => {
    requirePerm(principal, 'website.view', args.website_id);
    const s = await platform.websiteStatus(args.website_id);
    return {
      status: 'ok',
      website_id: args.website_id, lifecycle: s.website.status,
      deployment: s.deployment, rev: s.revision, preview: s.preview ? { id: s.preview.id, status: s.preview.status, revision_id: s.preview.revisionId, expires_at: s.preview.expiresAt, url: s.preview.status === 'ready' ? `${platform.config.platformUrl}${platform.previewUrl(s.preview.id, args.website_id, s.preview.expiresAt)}` : null } : null,
      port: s.deployment?.port ?? null, local_url: s.localUrl, public_url: s.publicUrl, hostname: s.routes.find((r) => r.state === 'active')?.hostname ?? null,
      routes: s.routes, database: s.database, blueprint_version: s.blueprintVersion, recent_operations: s.recentOperations,
    };
  });

  // ── Blueprint ───────────────────────────────────────────────────────────────
  tool(server, 'website_blueprint_get', 'Read the current (or a specific version of the) blueprint for a website.', {
    website_id: z.string(), version: z.number().int().positive().optional(),
  }, async (args, principal) => {
    requirePerm(principal, 'website.view', args.website_id);
    const rec = args.version ? await platform.blueprints.findByVersion(args.website_id, args.version) : await platform.blueprints.latest(args.website_id);
    if (!rec) throw new AppError('NOT_FOUND', 'Blueprint not found', 404);
    const versions = await platform.blueprints.list(args.website_id);
    return { status: 'ok', website_id: args.website_id, version: rec.version, validation_state: rec.validationState, issues: rec.issues, blueprint: rec.blueprint, versions: versions.map((v) => ({ version: v.version, created_at: v.createdAt, note: v.note })) };
  });

  tool(server, 'website_blueprint_validate', 'Validate a blueprint (stored version or supplied payload) and resolve its dependencies.', {
    website_id: z.string(), version: z.number().int().positive().optional(), blueprint: z.record(z.string(), z.unknown()).optional(),
  }, async (args, principal) => {
    requirePerm(principal, 'website.view', args.website_id);
    const r = await platform.validateBlueprintFor(args.website_id, args.blueprint, args.version);
    const errors = r.issues.filter((i) => i.severity === 'error');
    const warnings = r.issues.filter((i) => i.severity === 'warning');
    const questions = r.issues.filter((i) => i.severity === 'question');
    return { status: r.valid ? 'valid' : 'invalid', valid: r.valid, errors, warnings, questions, planned: r.plan ?? null };
  });

  tool(server, 'website_blueprint_update', 'Create a new blueprint version from a patch (or re-base on a template). Never discards previous versions.', {
    website_id: z.string(),
    blueprint_patch: z.record(z.string(), z.unknown()).optional().describe('Partial blueprint fields to merge, e.g. {"design":{"colors":{"primary":"#123456"}}}'),
    from_template: z.string().optional().describe('Re-apply a curated template (e.g. saas-starter) keeping website name/slug'),
    note: z.string().max(300).optional(),
  }, async (args, principal) => {
    requirePerm(principal, 'website.update', args.website_id);
    if (!args.blueprint_patch && !args.from_template) throw new AppError('VALIDATION_ERROR', 'Provide blueprint_patch or from_template', 422);
    const r = await platform.updateBlueprint(args.website_id, args.from_template ? { fromTemplate: args.from_template } : (args.blueprint_patch as Record<string, unknown>), principal, args.note ?? 'Updated via MCP');
    return { status: 'updated', website_id: args.website_id, version: r.record.version, changes: r.changes, issues: r.issues, next: 'Call website_generate or website_preview_start to build the new revision.' };
  });

  // ── Registries ──────────────────────────────────────────────────────────────
  tool(server, 'registry_components_list', 'Discover reusable frontend UI components (by category / text).', {
    category: z.enum(['layout', 'navigation', 'actions', 'content', 'forms', 'marketing', 'business']).optional(),
    query: z.string().optional(),
  }, async (args) => {
    const items = args.category || args.query ? searchComponents({ category: args.category, query: args.query }) : COMPONENT_MANIFESTS;
    return { status: 'ok', total: items.length, items: items.map((c) => ({ name: c.name, version: c.version, category: c.category, title: c.title, description: c.description, variants: c.variants.map((v) => v.name), props: c.props.map((p) => ({ name: p.name, type: p.type, required: !!p.required })), responsive: c.responsive, accessibility: c.accessibility })) };
  });

  tool(server, 'registry_modules_list', 'Discover reusable backend modules.', {
    query: z.string().optional(), category: z.string().optional(), compatibility: z.string().optional(),
  }, async (args) => {
    const items = args.query || args.category || args.compatibility ? searchModules({ query: args.query, category: args.category, compatibility: args.compatibility }) : MODULE_MANIFESTS;
    return { status: 'ok', total: items.length, items: items.map((m) => ({ name: m.name, version: m.version, category: m.category, title: m.title, description: m.description, dependencies: m.dependencies, schema_packages: m.schemaPackages, routes: m.routes.map((r) => `${r.method} ${r.path}`), admin_resources: m.adminResources.map((r) => r.resource), docs: m.docs })) };
  });

  tool(server, 'registry_schemas_list', 'Discover reusable PostgreSQL schema packages.', {
    query: z.string().optional(), module: z.string().optional(), entity: z.string().optional(),
  }, async (args) => {
    const items = args.query || args.module || args.entity ? searchSchemas({ query: args.query, module: args.module, entity: args.entity }) : SCHEMA_PACKAGES;
    return { status: 'ok', total: items.length, items: items.map((s) => ({ name: s.name, version: s.version, title: s.title, description: s.description, dependencies: s.dependencies, entities: s.entities.map((e) => ({ name: e.name, table: e.table, fields: e.fields.map((f) => f.name) })), migrations: s.migrations.map((m) => ({ id: m.id, destructive: m.destructive })) })) };
  });

  tool(server, 'templates_search', 'Search curated website templates by text, category and tags.', {
    query: z.string().optional(), category: z.string().optional(), tags: z.array(z.string()).optional(),
  }, async (args) => {
    const items = searchTemplates({ query: args.query, category: args.category, tags: args.tags });
    return {
      status: 'ok', total: items.length, categories: TEMPLATE_CATEGORIES,
      items: items.map((t) => ({ id: t.id, version: t.version, title: t.title, category: t.category, style: t.style, description: t.description, tags: t.tags, preview: t.preview, modules: ((t.blueprint as { modules?: Array<{ name: string }> }).modules ?? []).map((m) => m.name), docs: t.docs })),
    };
  });

  // ── Generation / preview / deploy ───────────────────────────────────────────
  tool(server, 'website_generate', 'Generate source code (frontend, backend, migrations, admin) from the blueprint. Async: returns operation_id.', {
    website_id: z.string(), blueprint_version: z.number().int().positive().optional(), idempotency_key: z.string().max(120).optional(),
  }, async (args, principal) => {
    requirePerm(principal, 'website.generate', args.website_id);
    const env = await startOperation({ kind: 'website.generate', websiteId: args.website_id, principal, perm: 'website.generate', args: { blueprintVersion: args.blueprint_version }, idempotencyKey: args.idempotency_key ? `generate:${args.website_id}:${args.idempotency_key}` : null });
    if (env.status === 'accepted') runInBackground(env.operation_id as string, async (opId) => {
      const g = await platform.pipeline.generate({ websiteId: args.website_id, blueprintVersion: args.blueprint_version, opId });
      return { revision_id: g.revision.id, revision_number: g.revision.revisionNumber, blueprint_version: g.revision.blueprintVersion, modules: g.plan.modules, schemas: g.plan.schemas, components: g.plan.components.map((c) => c.name), admin_resources: g.plan.adminResources.map((r) => r.resource) };
    });
    await platform.audit.log({ actorId: principal.userId, actorEmail: principal.email, action: 'mcp.website_generate', targetType: 'website', targetId: args.website_id });
    return env;
  });

  tool(server, 'website_preview_start', 'Build and start a protected live preview of the latest (or given) revision. Async: returns operation_id.', {
    website_id: z.string(), revision_id: z.string().optional(),
  }, async (args, principal) => {
    requirePerm(principal, 'website.preview', args.website_id);
    const env = await startOperation({ kind: 'website.preview.start', websiteId: args.website_id, principal, perm: 'website.preview', args: { revisionId: args.revision_id } });
    if (env.status === 'accepted') runInBackground(env.operation_id as string, async (opId) => {
      const info = await platform.pipeline.buildAndStartPreview({ websiteId: args.website_id, revisionId: args.revision_id, opId });
      return { preview_id: info.preview.id, revision: info.revisionNumber, port: info.port, url: `${platform.config.platformUrl}${info.urlPath}`, expires_at: info.preview.expiresAt, private: true };
    });
    return env;
  });

  tool(server, 'website_preview_status', 'Check preview status for a website (or preview id).', {
    website_id: z.string().optional(), preview_id: z.string().optional(), operation_id: z.string().optional(),
  }, async (args, principal) => {
    if (args.operation_id) { const r = await platform.operations.get(args.operation_id); if (!r) throw new AppError('NOT_FOUND', 'Operation not found', 404); return { status: 'ok', operation: operationEnvelope(r.operation), result: r.operation.result }; }
    if (!args.website_id) throw new AppError('VALIDATION_ERROR', 'Provide website_id, preview_id or operation_id', 422);
    requirePerm(principal, 'website.view', args.website_id);
    const p = await platform.previews.findActiveForWebsite(args.website_id);
    if (!p) return { status: 'none', message: 'No active preview' };
    const rev = p.revisionId ? await platform.revisions.findById(p.revisionId) : null;
    return { status: p.status, preview_id: p.id, website_id: p.websiteId, revision: rev ? { id: rev.id, number: rev.revisionNumber } : null, port: p.port, expires_at: p.expiresAt, url: p.status === 'ready' ? `${platform.config.platformUrl}${platform.previewUrl(p.id, p.websiteId, p.expiresAt)}` : null, error: p.error, private: true };
  });

  tool(server, 'website_preview_stop', 'Stop and clean up the active preview for a website.', { website_id: z.string() }, async (args, principal) => {
    requirePerm(principal, 'website.preview', args.website_id);
    const stopped = await platform.pipeline.stopPreview(args.website_id);
    return { status: 'ok', stopped, message: stopped ? 'Preview stopped' : 'No active preview' };
  });

  tool(server, 'website_build', 'Run the production build for the latest revision and validate it. Async: returns operation_id.', {
    website_id: z.string(), revision_id: z.string().optional(), idempotency_key: z.string().max(120).optional(),
  }, async (args, principal) => {
    requirePerm(principal, 'website.build', args.website_id);
    const env = await startOperation({ kind: 'website.build', websiteId: args.website_id, principal, perm: 'website.build', args: { revisionId: args.revision_id }, idempotencyKey: args.idempotency_key ? `build:${args.website_id}:${args.idempotency_key}` : null });
    if (env.status === 'accepted') runInBackground(env.operation_id as string, async (opId) => {
      const rev = args.revision_id ? await platform.revisions.findById(args.revision_id) : await platform.revisions.latest(args.website_id);
      if (!rev) throw new AppError('NOT_FOUND', 'No revision to build — run website_generate first', 404);
      const workspaceDir = `${platform.config.workspacesDir}/${rev.sourceRef.replace(/\\/g, '/')}`;
      await platform.operations.advance(opId, { stage: 'building', progress: 30, message: `Building revision ${rev.revisionNumber}` });
      const res = await platform.pipeline.runBuild({ workspaceDir, revisionNumber: rev.revisionNumber, slug: '' });
      await platform.revisions.update(rev.id, { buildLogs: res.logs, buildState: res.ok ? 'built' : 'failed', error: res.ok ? null : 'Build failed' });
      if (!res.ok) throw new AppError('BUILD_FAILED', 'Build failed — see logs', 500, { logs: res.logs.slice(-3000) });
      await platform.operations.advance(opId, { stage: 'done', progress: 95, message: 'Build succeeded' });
      return { revision_id: rev.id, revision_number: rev.revisionNumber, build_state: 'built' };
    });
    return env;
  });

  tool(server, 'website_deploy', 'Deploy a validated revision to an isolated Docker container on an auto-allocated port (3000–4000). Async: returns operation_id.', {
    website_id: z.string(), revision_id: z.string().optional(), idempotency_key: z.string().max(120).optional(),
  }, async (args, principal) => {
    requirePerm(principal, 'website.deploy', args.website_id);
    const env = await startOperation({ kind: 'website.deploy', websiteId: args.website_id, principal, perm: 'website.deploy', args: { revisionId: args.revision_id }, idempotencyKey: args.idempotency_key ? `deploy:${args.website_id}:${args.idempotency_key}` : null });
    if (env.status === 'accepted') runInBackground(env.operation_id as string, async (opId) => {
      const r = await platform.pipeline.deploy({ websiteId: args.website_id, revisionId: args.revision_id, opId });
      return { deployment_id: r.deployment.id, revision_id: r.deployment.revisionId, port: r.deployment.port, status: r.deployment.status, health: r.deployment.healthState, local_url: r.url };
    });
    await platform.audit.log({ actorId: principal.userId, actorEmail: principal.email, action: 'mcp.website_deploy', targetType: 'website', targetId: args.website_id });
    return env;
  });

  tool(server, 'website_publish', 'Publish the active healthy deployment at a hostname through the existing Cloudflare Tunnel. Requires explicit approval by default: returns awaiting_approval with an operation_id; confirm with approval_ref via website_publish_approve (or pass approve=true with approval_ref).', {
    website_id: z.string().optional(), deployment_id: z.string().optional(),
    hostname: z.string().describe('Public hostname, e.g. atlas-restaurant.my-domain.com'),
    approval_ref: z.string().max(200).optional().describe('Human approval reference (ticket/name); required to complete publishing'),
    approve: z.boolean().optional().describe('Set true together with approval_ref to publish immediately'),
  }, async (args, principal) => {
    const websiteId = args.website_id;
    if (!websiteId) throw new AppError('VALIDATION_ERROR', 'website_id is required', 422);
    requirePerm(principal, 'website.publish', websiteId);
    const website = await platform.websites.findById(websiteId);
    if (!website) throw new AppError('NOT_FOUND', 'Website not found', 404);
    const dep = args.deployment_id ? await platform.deployments.findById(args.deployment_id) : await platform.deployments.activeForWebsite(websiteId);
    if (!dep || dep.websiteId !== websiteId) throw new AppError('DEPLOYMENT_FAILED', 'No active deployment — call website_deploy first', 409);
    if (!dep.port || dep.healthState !== 'healthy') throw new AppError('DEPLOYMENT_FAILED', 'Active deployment is not healthy — the website must be deployed and healthy before publishing', 409);
    const existingForHost = await platform.routes.findByHostname(args.hostname.trim().toLowerCase());
    const hostname = await platform.cloudflare.validateHostname(args.hostname, existingForHost && existingForHost.websiteId === websiteId ? existingForHost.id : undefined);
    const request = await platform.cloudflare.request({ websiteId, deploymentId: dep.id, hostname, port: dep.port, approveNow: args.approve === true && !!args.approval_ref, approvalRef: args.approval_ref ?? null });
    const needsApproval = platform.config.cloudflare.requireApproval && !(args.approve === true && args.approval_ref);
    const op = await platform.operations.create({ kind: 'website.publish', websiteId, deploymentId: dep.id, stage: 'publishing', status: needsApproval ? 'awaiting_approval' : 'queued', approvalRequired: needsApproval, input: { hostname, routeId: request.route.id }, requestedBy: principal.userId, idempotencyKey: `publish:${websiteId}:${hostname}` });
    await platform.operations.advance(op.id, { stage: 'publishing', status: needsApproval ? 'awaiting_approval' : 'running', progress: 60, message: needsApproval ? `Awaiting approval to publish ${hostname}` : `Publishing ${hostname} via Cloudflare Tunnel`, data: { routeId: request.route.id, hostname } });
    if (needsApproval) {
      return { status: 'awaiting_approval', operation_id: op.id, website_id: websiteId, route_id: request.route.id, hostname, approval_required: true, message: `Publishing ${hostname} requires explicit approval. Call website_publish_approve with operation_id '${op.id}' and an approval_ref.` };
    }
    runInBackground(op.id, async (opId) => {
      await platform.operations.advance(opId, { stage: 'publishing', progress: 70, message: `Configuring tunnel ingress + DNS for ${hostname}` });
      const published = await platform.cloudflare.approve(request.route.id, args.approval_ref ?? `mcp:${principal.email ?? principal.userId}`);
      await platform.websites.update(websiteId, { status: 'published' });
      return { route_id: published.id, hostname: published.hostname, state: published.state, url: `https://${published.hostname}` };
    });
    await platform.audit.log({ actorId: principal.userId, actorEmail: principal.email, action: 'mcp.website_publish', targetType: 'website', targetId: websiteId, metadata: { hostname } });
    return operationEnvelope(op, true);
  });

  tool(server, 'website_publish_approve', 'Approve a pending publish operation (human approval reference) and complete the Cloudflare Tunnel route + DNS configuration.', {
    operation_id: z.string().optional().describe('The awaiting_approval publish operation id'),
    route_id: z.string().optional().describe('Or the domain route id (rr_…)'),
    approval_ref: z.string().trim().min(1).max(200).describe('Reference of the human approval, e.g. "ticket-123 / Zouhair"'),
  }, async (args, principal) => {
    requirePerm(principal, 'website.publish');
    let opId = args.operation_id;
    let routeId = args.route_id;
    if (opId) {
      const op = await platform.operations.findById(opId);
      if (!op) throw new AppError('NOT_FOUND', 'Operation not found', 404);
      if (op.kind !== 'website.publish') throw new AppError('VALIDATION_ERROR', 'Operation is not a publish operation', 422);
      routeId = routeId ?? (op.input as { routeId?: string }).routeId;
      await platform.operations.approve(opId, principal.userId);
    } else if (routeId) {
      const existing = await platform.operations.findByIdempotencyKey(`approve:${routeId}`);
      opId = existing?.id;
      if (!opId) {
        const route = await platform.routes.findById(routeId);
        if (!route) throw new AppError('NOT_FOUND', 'Route not found', 404);
        const op = await platform.operations.create({ kind: 'website.publish', websiteId: route.websiteId, deploymentId: route.deploymentId, input: { routeId, hostname: route.hostname, approvalRef: args.approval_ref }, idempotencyKey: `approve:${routeId}`, requestedBy: principal.userId });
        opId = op.id;
      }
    }
    if (!routeId || !opId) throw new AppError('VALIDATION_ERROR', 'Provide operation_id or route_id', 422);
    const route = await platform.routes.findById(routeId);
    if (!route) throw new AppError('NOT_FOUND', 'Route not found', 404);
    const routeIdFinal = routeId; const opIdFinal = opId;
    runInBackground(opIdFinal, async (op) => {
      await platform.operations.advance(op, { stage: 'publishing', progress: 80, message: `Configuring tunnel ingress + DNS for ${route.hostname}` });
      const published = await platform.cloudflare.approve(routeIdFinal, args.approval_ref);
      await platform.websites.update(route.websiteId, { status: 'published' });
      return { route_id: published.id, hostname: published.hostname, state: published.state, url: `https://${published.hostname}`, approval_ref: args.approval_ref };
    });
    await platform.audit.log({ actorId: principal.userId, actorEmail: principal.email, action: 'mcp.website_publish_approve', targetType: 'route', targetId: routeId, metadata: { approvalRef: args.approval_ref, operationId: opId } });
    const op = await platform.operations.findById(opId);
    return { status: 'accepted', operation_id: opId, route_id: routeId, hostname: route.hostname, message: 'Publishing in progress — poll operation_get.' };
  });

  tool(server, 'website_unpublish', 'Remove the public route for a website or hostname.', {
    website_id: z.string().optional(), hostname: z.string().optional(), route_id: z.string().optional(),
  }, async (args, principal) => {
    let route = null;
    if (args.route_id) route = await platform.routes.findById(args.route_id);
    else if (args.hostname) route = await platform.routes.findByHostname(args.hostname.toLowerCase());
    else if (args.website_id) route = (await platform.routes.listForWebsite(args.website_id)).find((r) => r.state === 'active' || r.state === 'pending_approval') ?? null;
    if (!route) throw new AppError('NOT_FOUND', 'No matching route found', 404);
    requirePerm(principal, 'website.publish', route.websiteId);
    const op = await platform.operations.create({ kind: 'website.unpublish', websiteId: route.websiteId, input: { routeId: route.id, hostname: route.hostname }, requestedBy: principal.userId });
    runInBackground(op.id, async () => {
      const r = await platform.cloudflare.unpublish(route!.id);
      const active = (await platform.routes.listForWebsite(route!.websiteId)).some((x) => x.state === 'active');
      if (!active) await platform.websites.update(route!.websiteId, { status: 'healthy' });
      return { route_id: r.id, hostname: r.hostname, state: r.state };
    });
    await platform.audit.log({ actorId: principal.userId, actorEmail: principal.email, action: 'mcp.website_unpublish', targetType: 'route', targetId: route.id });
    return operationEnvelope(op, true);
  });

  tool(server, 'website_restart', 'Restart the active deployment container and verify health.', { website_id: z.string(), idempotency_key: z.string().max(120).optional() }, async (args, principal) => {
    requirePerm(principal, 'website.restart', args.website_id);
    const env = await startOperation({ kind: 'website.restart', websiteId: args.website_id, principal, perm: 'website.restart' });
    if (env.status === 'accepted') runInBackground(env.operation_id as string, async (opId) => { await platform.pipeline.restartWebsite(args.website_id, opId); return { restarted: true }; });
    return env;
  });

  tool(server, 'website_stop', 'Stop the active deployment (container stopped, port reservation kept until delete).', { website_id: z.string() }, async (args, principal) => {
    requirePerm(principal, 'website.stop', args.website_id);
    const op = await platform.operations.create({ kind: 'website.stop', websiteId: args.website_id, requestedBy: principal.userId });
    try {
      await platform.operations.advance(op.id, { stage: 'deploying', progress: 30, message: 'Stopping deployment' });
      await platform.pipeline.stopWebsite(args.website_id, op.id);
    } catch (e) { await platform.operations.fail(op.id, e); throw e; }
    await platform.audit.log({ actorId: principal.userId, actorEmail: principal.email, action: 'mcp.website_stop', targetType: 'website', targetId: args.website_id });
    const done = await platform.operations.findById(op.id);
    return operationEnvelope(done!, false);
  });

  tool(server, 'website_rollback', 'Roll back to the previous healthy deployment (or a specific revision).', {
    website_id: z.string(), target_revision: z.string().optional().describe('Revision id to roll back to; defaults to the previous healthy deployment'),
  }, async (args, principal) => {
    requirePerm(principal, 'website.rollback', args.website_id);
    const env = await startOperation({ kind: 'website.rollback', websiteId: args.website_id, principal, perm: 'website.rollback', args: { targetRevisionId: args.target_revision } });
    if (env.status === 'accepted') runInBackground(env.operation_id as string, async (opId) => { await platform.pipeline.rollback(args.website_id, args.target_revision, opId); return { rolled_back: true }; });
    return env;
  });

  tool(server, 'website_admin_generate', 'Regenerate the admin dashboard configuration/source for a website (by generating a new revision with the given modules applied).', {
    website_id: z.string(), modules: z.array(z.string()).optional(),
  }, async (args, principal) => {
    requirePerm(principal, 'website.generate', args.website_id);
    if (args.modules?.length) {
      const latest = await platform.blueprints.latest(args.website_id);
      if (!latest) throw new AppError('NOT_FOUND', 'Blueprint not found', 404);
      const merged = [...new Map([...latest.blueprint.modules, ...args.modules.map((name) => ({ name, version: '1' }))].map((m) => [m.name, m])).values()];
      const r = await platform.updateBlueprint(args.website_id, { modules: merged } as never, principal, 'Admin modules updated via MCP');
      const op = await platform.operations.create({ kind: 'website.admin.generate', websiteId: args.website_id, input: { version: r.record.version }, requestedBy: principal.userId });
      runInBackground(op.id, async (opId) => { const g = await platform.pipeline.generate({ websiteId: args.website_id, blueprintVersion: r.record.version, opId }); return { revision_id: g.revision.id, blueprint_version: r.record.version, admin_resources: g.plan.adminResources.map((x) => x.resource) }; });
      return { status: 'accepted', operation_id: op.id, website_id: args.website_id, blueprint_version: r.record.version };
    }
    // No module change: report current admin config from the resolved plan.
    const latest = await platform.blueprints.latest(args.website_id);
    if (!latest) throw new AppError('NOT_FOUND', 'Blueprint not found', 404);
    const plan = platform.resolveBlueprint(latest.blueprint);
    return { status: 'ok', website_id: args.website_id, admin: latest.blueprint.admin, resources: plan.adminResources, path: latest.blueprint.admin.path, note: 'Pass modules:[…] to add admin-managed modules and regenerate.' };
  });

  tool(server, 'website_logs', 'Fetch build and/or runtime logs for a website (sanitized).', {
    website_id: z.string(), type: z.enum(['build', 'runtime', 'all']).optional().default('all'), tail: z.number().int().min(1).max(500).optional(),
  }, async (args, principal) => {
    requirePerm(principal, 'website.logs', args.website_id);
    const rev = await platform.revisions.latest(args.website_id);
    const dep = await platform.deployments.activeForWebsite(args.website_id);
    const out: Record<string, unknown> = { status: 'ok', website_id: args.website_id };
    if (args.type !== 'runtime') out.build = { revision: rev?.revisionNumber ?? null, state: rev?.buildState ?? null, error: rev?.error ?? null, logs: (rev?.buildLogs ?? '').slice(-8000) };
    if (args.type !== 'build') {
      let live = '';
      if (dep?.containerName) { const { dockerManager } = await import('@webfactory/core'); live = await dockerManager(platform.config).logs(dep.containerName, args.tail ?? 150).catch(() => ''); }
      out.runtime = { deployment_id: dep?.id ?? null, status: dep?.status ?? null, health: dep?.healthState ?? null, error: dep?.error ?? null, logs: live || dep?.logsExcerpt || '' };
    }
    return out;
  });

  tool(server, 'website_delete', 'Delete a website and all its resources (containers, routes, port reservations, rows; database only when drop_database=true). Requires confirmation=<slug>.', {
    website_id: z.string(), confirmation: z.string().describe('Must equal the website slug'), drop_database: z.boolean().optional().default(false),
  }, async (args, principal) => {
    requirePerm(principal, 'website.delete', args.website_id);
    const website = await platform.websites.findById(args.website_id);
    if (!website) throw new AppError('NOT_FOUND', 'Website not found', 404);
    if (args.confirmation !== website.slug) throw new AppError('VALIDATION_ERROR', `Confirmation must equal the website slug ('${website.slug}')`, 422);
    const op = await platform.operations.create({ kind: 'website.destroy', websiteId: args.website_id, input: { dropDatabase: args.drop_database === true }, requestedBy: principal.userId });
    try {
      await platform.operations.advance(op.id, { stage: 'deploying', progress: 20, message: 'Removing website resources' });
      await platform.pipeline.destroyWebsite(args.website_id, { dropDatabase: args.drop_database === true }, op.id);
    } catch (e) { await platform.operations.fail(op.id, e); throw e; }
    await platform.audit.log({ actorId: principal.userId, actorEmail: principal.email, action: 'mcp.website_delete', targetType: 'website', targetId: args.website_id, metadata: { dropDatabase: args.drop_database === true } });
    const done = await platform.operations.findById(op.id);
    return { status: 'deleted', website_id: args.website_id, operation_id: op.id, database_dropped: args.drop_database === true };
  });

  // ── Operations ──────────────────────────────────────────────────────────────
  tool(server, 'operation_get', 'Poll a long-running operation: status, real stage, progress, events and result.', { operation_id: z.string() }, async (args, principal) => {
    const r = await platform.operations.get(args.operation_id);
    if (!r) throw new AppError('NOT_FOUND', 'Operation not found', 404);
    if (r.operation.websiteId) requirePerm(principal, 'website.view', r.operation.websiteId);
    return {
      status: 'ok', operation_id: r.operation.id, kind: r.operation.kind, state: r.operation.status, stage: r.operation.stage, progress: r.operation.progress,
      message: r.operation.message, website_id: r.operation.websiteId, approval_required: r.operation.approvalRequired, approved_by: r.operation.approvedBy,
      error: r.operation.error, result: r.operation.result, created_at: r.operation.createdAt, finished_at: r.operation.finishedAt,
      events: r.events.map((e) => ({ stage: e.stage, status: e.status, progress: e.progress, message: e.message, created_at: e.createdAt })),
    };
  });

  tool(server, 'operations_list', 'List recent operations, optionally filtered by website.', { website_id: z.string().optional(), status: z.string().optional(), limit: z.number().int().min(1).max(100).optional() }, async (args, principal) => {
    if (args.website_id) requirePerm(principal, 'website.view', args.website_id);
    const r = await platform.operations.list({ websiteId: args.website_id, status: args.status, limit: args.limit ?? 25 });
    return { status: 'ok', total: r.total, items: r.items.map((o) => ({ operation_id: o.id, kind: o.kind, state: o.status, stage: o.stage, progress: o.progress, website_id: o.websiteId, message: o.message, created_at: o.createdAt, finished_at: o.finishedAt })) };
  });

  // ── Categories of platform admin actions exposed through MCP ────────────────
  tool(server, 'ports_list', 'List allocated ports, configured reserved ports and utilization in the 3000–4000 range.', {}, async (_args, principal) => {
    requirePerm(principal, 'ports.manage');
    const [active, reserved, utilization] = await Promise.all([platform.ports.active(), platform.ports.getReserved(), platform.ports.utilization()]);
    return { status: 'ok', range: { start: platform.config.portRangeStart, end: platform.config.portRangeEnd }, utilization, reserved_ports: reserved, allocations: active.map((r) => ({ port: r.port, purpose: r.purpose, state: r.state, website_id: r.websiteId, deployment_id: r.deploymentId, preview_id: r.previewId, reserved_at: r.reservedAt })) };
  });

  tool(server, 'ports_reserved_set', 'Replace the list of ports that must never be auto-allocated.', { ports: z.array(z.number().int().min(1).max(65535)).max(500) }, async (args, principal) => {
    requirePerm(principal, 'ports.manage');
    const saved = await platform.ports.setReserved(args.ports, principal.userId);
    await platform.audit.log({ actorId: principal.userId, actorEmail: principal.email, action: 'mcp.ports_reserved_set', metadata: { ports: saved } });
    return { status: 'ok', reserved_ports: saved };
  });

  tool(server, 'cloudflare_routes_list', 'List domain routes (published/pending/failed) with tunnel port mapping.', {}, async (_args, principal) => {
    requirePerm(principal, 'routes.manage');
    const list = await platform.routes.listAll();
    return {
      status: 'ok', cloudflare: { enabled: platform.config.cloudflare.enabled, configured: !!(platform.config.cloudflare.apiToken && platform.config.cloudflare.accountId && platform.config.cloudflare.tunnelId), require_approval: platform.config.cloudflare.requireApproval, base_domains: platform.config.cloudflare.baseDomains },
      routes: list.map((r) => ({ route_id: r.id, website_id: r.websiteId, hostname: r.hostname, port: r.port, state: r.state, approval_required: r.approvalRequired, approval_ref: r.approvalRef, published_at: r.publishedAt, url: r.state === 'active' ? `https://${r.hostname}` : null, last_error: r.lastError })),
    };
  });

  tool(server, 'cloudflare_reconcile', 'Compare desired routes (DB) with the actual tunnel configuration and report drift; optionally fix it.', { fix: z.boolean().optional().default(false) }, async (args, principal) => {
    requirePerm(principal, 'routes.manage');
    const r = await platform.cloudflare.reconcile(args.fix === true);
    await platform.audit.log({ actorId: principal.userId, actorEmail: principal.email, action: 'mcp.cloudflare_reconcile', metadata: { drift: r.drift.length, fixed: r.fixed } });
    return { status: 'ok', drift: r.drift, fixed: r.fixed, unmanaged: r.unmanaged, note: 'Only WebFactory-managed hostnames are reported as drift or changed by fix; unmanaged rules in the same tunnel are preserved.' };
  });

  tool(server, 'templates_list', 'Alias for templates_search (list all curated templates).', {}, async () => {
    return { status: 'ok', total: TEMPLATE_SEARCH_ALL().length, items: TEMPLATE_SEARCH_ALL().map((t) => ({ id: t.id, version: t.version, title: t.title, category: t.category, description: t.description, tags: t.tags })) };
  });

  tool(server, 'website_members_list', 'List website members and roles.', { website_id: z.string() }, async (args, principal) => {
    requirePerm(principal, 'website.view', args.website_id);
    const list = await (await import('@webfactory/db')).membershipsRepo(platform.pool).listForWebsite(args.website_id);
    return { status: 'ok', items: list.map((m) => ({ user_id: m.userId, email: m.email, name: m.name, role: m.role })) };
  });

  return server;
}

// Local helper (keeps the tool definition terse)
export const TEMPLATE_SEARCH_ALL = () => searchTemplates({});
export { getTemplate, unauthorized };
