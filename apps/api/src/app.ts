import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AppError, PERMISSIONS, ROLES, WEBSITE_ROLES, ROLE_LABELS, conflict, forbidden, newId, notFound, unauthorized, validationError,
  type Permission, type Principal, type Role,
} from '@webfactory/shared';
import type { DbPool } from '@webfactory/db';
import { SESSION_COOKIE, parseCookies, type AuthService } from '@webfactory/auth';


declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal | null;
    authRequired: () => Promise<Principal>;
    requirePerm: (perm: Permission, websiteId?: string) => Promise<Principal>;
    sessionToken?: string;
  }
}

export interface ApiAppOptions {
  platform: import('@webfactory/core').Platform;
}

/**
 * Management API (Fastify). Cookie session auth (or Bearer API token); RBAC enforced per route.
 * The dashboard (`apps/web`) and the MCP server are clients of the same core services.
 */
export async function buildApiApp(opts: ApiAppOptions): Promise<FastifyInstance> {
  const { platform } = opts;
  const { pool, auth, config } = platform;
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' }, trustProxy: true, bodyLimit: 2 * 1024 * 1024 });

  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'SAMEORIGIN');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    return payload;
  });

  // CORS for the dashboard origin (same-origin in prod behind a reverse proxy; dev dashboard on :4000 → API :4100 with credentials).
  app.addHook('onRequest', async (req, reply) => {
    const origin = req.headers.origin;
    const allowed = (process.env.CORS_ORIGINS ?? `${config.platformUrl},http://localhost:4000`).split(',').map((s) => s.trim());
    if (origin && allowed.includes(origin)) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Access-Control-Allow-Credentials', 'true');
      reply.header('Vary', 'Origin');
      reply.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      reply.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') { reply.code(204).send(); return reply; }
  });

  // ── error handling ──────────────────────────────────────────────────────────
  app.setErrorHandler((err: { statusCode?: number; code?: string; message: string; details?: unknown }, req, reply) => {
    if (err instanceof AppError) return reply.code(err.status).send({ error: err.toJSON() });
    const status = err.statusCode ?? 500;
    if (status >= 500) req.log.error({ err: err.message }, 'request failed');
    const code = err.code === 'FST_ERR_CTP_INVALID_JSON_BODY' ? 'VALIDATION_ERROR' : status >= 500 ? 'INTERNAL_ERROR' : 'VALIDATION_ERROR';
    return reply.code(status >= 500 ? 500 : status).send({ error: { code, message: status >= 500 ? 'Internal server error' : err.message } });
  });
  app.setNotFoundHandler((req, reply) => reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Endpoint not found' } }));

  // ── auth helpers ────────────────────────────────────────────────────────────
  app.decorateRequest('principal', null);
  app.addHook('onRequest', async (req) => {
    const cookies = parseCookies(req.headers.cookie);
    const session = cookies[SESSION_COOKIE];
    req.sessionToken = session;
    let principal = await auth.principalFromSession(session);
    if (!principal) {
      const h = req.headers.authorization;
      if (h?.startsWith('Bearer ')) principal = await auth.principalFromBearer(h.slice(7).trim());
    }
    req.principal = principal;
  });

  app.decorateRequest('authRequired', async function (this: FastifyRequest) {
    if (!this.principal) throw unauthorized();
    return this.principal;
  });
  app.decorateRequest('requirePerm', async function (this: FastifyRequest, perm: Permission, websiteId?: string) {
    const p = this.principal;
    if (!p) throw unauthorized();
    if (!auth.can(p, perm, websiteId)) throw forbidden(`Missing permission: ${perm}`);
    return p;
  });

  // ── health ──────────────────────────────────────────────────────────────────
  app.get('/api/health', async () => {
    let db = false;
    try { await pool.query('SELECT 1'); db = true; } catch { /* down */ }
    return { status: db ? 'ok' : 'degraded', db, version: '0.1.0', time: new Date().toISOString() };
  });

  // ── auth routes ─────────────────────────────────────────────────────────────
  const loginSchema = z.object({ email: z.string().trim().min(3).max(254), password: z.string().min(1).max(200) });

  app.post('/api/auth/login', async (req, reply) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) throw validationError('Email and password are required');
    const r = await auth.login({ id: newId('session'), email: parsed.data.email, password: parsed.data.password, ip: req.ip, userAgent: String(req.headers['user-agent'] ?? '') });
    // Secure is only set when the platform is actually served over HTTPS (or COOKIE_SECURE=true);
    // a Secure cookie over plain http (e.g. http://<lan-ip>:4000) is silently dropped by browsers.
    reply.header('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(r.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 3600}${config.cookieSecure ? '; Secure' : ''}`);
    await platform.audit.log({ actorId: r.user.id, actorEmail: r.user.email, action: 'auth.login', targetType: 'user', targetId: r.user.id, ip: req.ip });
    return { user: { id: r.user.id, email: r.user.email, name: r.user.name, role: r.user.role }, principal: r.principal };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    await auth.logout(req.sessionToken);
    reply.header('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${config.cookieSecure ? '; Secure' : ''}`);
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => ({ principal: req.principal, user: req.principal ? { id: req.principal.userId, email: req.principal.email, name: req.principal.name, role: req.principal.role } : null }));

  app.post('/api/auth/change-password', async (req) => {
    const p = await req.authRequired();
    const body = z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(8).max(200) }).safeParse(req.body);
    if (!body.success) throw validationError('New password must be at least 8 characters');
    await auth.changePassword(p.userId, body.data.currentPassword, body.data.newPassword);
    return { ok: true };
  });

  // ── users & tokens (platform.manage / users.manage) ────────────────────────
  app.get('/api/users', async (req) => {
    await req.requirePerm('users.manage');
    const list = await platform.users.list();
    return { items: list.map((u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, status: u.status, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt })) };
  });

  app.post('/api/users', async (req) => {
    const p = await req.requirePerm('users.manage');
    const body = z.object({ email: z.string().email(), name: z.string().max(80).default(''), password: z.string().min(8).max(200), role: z.enum(ROLES).default('viewer') }).safeParse(req.body);
    if (!body.success) throw validationError('Invalid user data', body.error.issues);
    const created = await auth.register({ id: newId('user'), email: body.data.email, name: body.data.name, password: body.data.password, role: body.data.role as Role });
    await platform.audit.log({ actorId: p.userId, actorEmail: p.email, action: 'user.create', targetType: 'user', targetId: created.id, metadata: { role: created.role } });
    return { user: { id: created.id, email: created.email, name: created.name, role: created.role } };
  });

  app.patch('/api/users/:id', async (req) => {
    const p = await req.requirePerm('users.manage');
    const { id } = req.params as { id: string };
    const body = z.object({ name: z.string().max(80).optional(), role: z.enum(ROLES).optional(), status: z.enum(['active', 'disabled']).optional() }).safeParse(req.body);
    if (!body.success) throw validationError('Invalid update', body.error.issues);
    const target = await platform.users.findById(id);
    if (!target) throw notFound('User', id);
    // Guard: the last platform owner cannot be demoted or disabled.
    if (target.role === 'platform_owner' && (body.data.role && body.data.role !== 'platform_owner' || body.data.status === 'disabled')) {
      const owners = (await platform.users.list()).filter((u) => u.role === 'platform_owner' && u.status === 'active');
      if (owners.length <= 1) throw conflict('Cannot demote or disable the last platform owner');
    }
    const updated = await platform.users.update(id, body.data);
    await platform.audit.log({ actorId: p.userId, actorEmail: p.email, action: 'user.update', targetType: 'user', targetId: id, metadata: body.data });
    return { user: updated ? { id: updated.id, email: updated.email, name: updated.name, role: updated.role, status: updated.status } : null };
  });

  app.get('/api/auth/tokens', async (req) => {
    const p = await req.authRequired();
    const list = await (await import('@webfactory/db')).apiTokensRepo(pool).listForUser(p.userId);
    return { items: list.map((t) => ({ id: t.id, name: t.name, createdAt: t.createdAt, lastUsedAt: t.lastUsedAt, revokedAt: t.revokedAt })) };
  });

  app.post('/api/auth/tokens', async (req) => {
    const p = await req.authRequired();
    const body = z.object({ name: z.string().trim().min(1).max(60) }).safeParse(req.body);
    if (!body.success) throw validationError('Token name is required');
    const tok = await auth.issueApiToken(p.userId, body.data.name);
    await platform.audit.log({ actorId: p.userId, actorEmail: p.email, action: 'token.create', targetType: 'token', targetId: tok.id });
    return { id: tok.id, token: tok.token, note: 'Store this token now — it is not shown again.' };
  });

  app.delete('/api/auth/tokens/:id', async (req) => {
    const p = await req.authRequired();
    const { id } = req.params as { id: string };
    const ok = await (await import('@webfactory/db')).apiTokensRepo(pool).revoke(id);
    if (!ok) throw notFound('Token', id);
    await platform.audit.log({ actorId: p.userId, actorEmail: p.email, action: 'token.revoke', targetType: 'token', targetId: id });
    return { ok: true };
  });

  // ── websites ────────────────────────────────────────────────────────────────
  const createWebsiteSchema = z.object({
    intent: z.string().min(5).max(4000).optional(),
    name: z.string().min(1).max(80).optional(),
    slug: z.string().min(2).max(63).optional(),
    type: z.string().optional(),
    templateId: z.string().optional(),
    hostname: z.string().nullable().optional(),
    blueprint: z.unknown().optional(),
  });

  async function visibleWebsite(req: FastifyRequest, websiteId: string, perm: Permission) {
    const p = req.principal;
    if (!p) throw unauthorized();
    const website = await platform.websites.findById(websiteId);
    if (!website) throw notFound('Website', websiteId);
    // Non-platform users only see websites they own / are members of.
    const isPlatform = p.role === 'platform_owner' || p.role === 'platform_admin' || p.role === 'developer';
    if (!isPlatform) {
      const member = p.memberships?.some((m) => m.websiteId === websiteId);
      if (website.ownerId !== p.userId && !member) throw notFound('Website', websiteId);
    }
    if (!auth.can(p, perm, websiteId)) throw forbidden(`Missing permission: ${perm}`);
    return { p, website };
  }

  app.get('/api/websites', async (req) => {
    const p = await req.authRequired();
    const q = req.query as { status?: string; q?: string; limit?: string; offset?: string };
    const isPlatform = p.role === 'platform_owner' || p.role === 'platform_admin' || p.role === 'developer';
    let items;
    let total: number;
    if (isPlatform) {
      const r = await platform.websites.list({ status: q.status, q: q.q, limit: Number(q.limit) || 50, offset: Number(q.offset) || 0 });
      items = r.items; total = r.total;
    } else {
      const all = await platform.websites.listAllOwnedOrMember(p.userId);
      const filtered = all.filter((w) => (!q.status || w.status === q.status) && (!q.q || `${w.name} ${w.slug}`.toLowerCase().includes(q.q.toLowerCase())));
      items = filtered; total = filtered.length;
    }
    const activeDeps = await platform.deployments.listActive();
    const portBySite = new Map(activeDeps.map((d) => [d.websiteId, d.port]));
    const allRoutes = await platform.routes.listAll();
    const routeBySite = new Map(allRoutes.filter((r) => r.state === 'active').map((r) => [r.websiteId, r.hostname]));
    return {
      items: items.map((w) => ({
        id: w.id, name: w.name, slug: w.slug, type: w.type, status: w.status, description: w.description, updatedAt: w.updatedAt, createdAt: w.createdAt,
        port: portBySite.get(w.id) ?? null, hostname: routeBySite.get(w.id) ?? null, templateId: w.templateId, blueprintVersion: w.currentBlueprintVersion,
      })),
      total,
    };
  });

  app.post('/api/websites', async (req, reply) => {
    await req.requirePerm('website.create');
    const parsed = createWebsiteSchema.safeParse(req.body);
    if (!parsed.success) throw validationError('Invalid website request', parsed.error.issues);
    const result = await platform.createWebsite(parsed.data as Parameters<typeof platform.createWebsite>[0], req.principal);
    await platform.audit.log({ actorId: req.principal?.userId, actorEmail: req.principal?.email, action: 'website.create', targetType: 'website', targetId: result.website.id, metadata: { template: result.templateId } });
    return reply.code(201).send({ website: result.website, blueprintVersion: result.blueprint.version, issues: result.blueprint.issues, templateId: result.templateId });
  });

  app.get('/api/websites/:id', async (req) => {
    const { id } = req.params as { id: string };
    await visibleWebsite(req, id, 'website.view');
    return platform.websiteStatus(id);
  });

  app.patch('/api/websites/:id', async (req) => {
    const { id } = req.params as { id: string };
    const { p } = await visibleWebsite(req, id, 'website.update');
    const body = z.object({ name: z.string().min(1).max(80).optional(), description: z.string().max(2000).optional() }).safeParse(req.body);
    if (!body.success) throw validationError('Invalid update', body.error.issues);
    const updated = await platform.websites.update(id, body.data);
    await platform.audit.log({ actorId: p.userId, actorEmail: p.email, action: 'website.update', targetType: 'website', targetId: id, metadata: body.data });
    return { website: updated };
  });

  app.delete('/api/websites/:id', async (req) => {
    const { id } = req.params as { id: string };
    const { p, website } = await visibleWebsite(req, id, 'website.delete');
    const q = (req.query as { confirmation?: string; dropDatabase?: string });
    if (q.confirmation !== website.slug) throw validationError(`Deletion requires confirmation=<slug> (expected '${website.slug}')`);
    const op = await platform.operations.create({ kind: 'website.destroy', websiteId: id, input: { dropDatabase: q.dropDatabase === 'true' }, requestedBy: p.userId });
    try {
      await platform.operations.advance(op.id, { stage: 'deploying', progress: 20, message: 'Removing website resources' });
      await platform.pipeline.destroyWebsite(id, { dropDatabase: q.dropDatabase === 'true' }, op.id);
    } catch (e) { await platform.operations.fail(op.id, e); throw e; }
    await platform.audit.log({ actorId: p.userId, actorEmail: p.email, action: 'website.delete', targetType: 'website', targetId: id, metadata: { dropDatabase: q.dropDatabase === 'true' } });
    return { ok: true, operationId: op.id };
  });

  // ── blueprint ───────────────────────────────────────────────────────────────
  app.get('/api/websites/:id/blueprint', async (req) => {
    const { id } = req.params as { id: string };
    await visibleWebsite(req, id, 'website.view');
    const q = req.query as { version?: string };
    const version = q.version ? Number(q.version) : undefined;
    const rec = version ? await platform.blueprints.findByVersion(id, version) : await platform.blueprints.latest(id);
    if (!rec) throw notFound('Blueprint', id);
    const versions = await platform.blueprints.list(id);
    return { blueprint: rec.blueprint, version: rec.version, validationState: rec.validationState, issues: rec.issues, createdAt: rec.createdAt, versions: versions.map((v) => ({ version: v.version, createdAt: v.createdAt, note: v.note, validationState: v.validationState })) };
  });

  app.get('/api/websites/:id/blueprint/versions', async (req) => {
    const { id } = req.params as { id: string };
    await visibleWebsite(req, id, 'website.view');
    const versions = await platform.blueprints.list(id);
    return { items: versions.map((v) => ({ version: v.version, createdAt: v.createdAt, note: v.note, validationState: v.validationState, createdBy: v.createdBy })) };
  });

  app.post('/api/websites/:id/blueprint/validate', async (req) => {
    const { id } = req.params as { id: string };
    await visibleWebsite(req, id, 'website.view');
    const body = (req.body ?? {}) as { blueprint?: unknown; version?: number };
    return platform.validateBlueprintFor(id, body.blueprint, body.version);
  });

  app.post('/api/websites/:id/blueprint', async (req) => {
    const { id } = req.params as { id: string };
    const { p } = await visibleWebsite(req, id, 'website.update');
    const body = (req.body ?? {}) as { patch?: Record<string, unknown>; fromTemplate?: string; overrides?: Record<string, unknown>; note?: string };
    if (!body.patch && !body.fromTemplate) throw validationError('Provide `patch` (blueprint fields to change) or `fromTemplate`');
    const result = await platform.updateBlueprint(id, body.fromTemplate ? { fromTemplate: body.fromTemplate, overrides: body.overrides } : (body.patch as Record<string, unknown>), p, body.note ?? '');
    await platform.audit.log({ actorId: p.userId, actorEmail: p.email, action: 'blueprint.update', targetType: 'website', targetId: id, metadata: { version: result.record.version, changes: result.changes } });
    return { version: result.record.version, changes: result.changes, issues: result.issues, blueprint: result.record.blueprint };
  });

  // ── operations & async actions ──────────────────────────────────────────────
  app.get('/api/operations', async (req) => {
    const p = await req.authRequired();
    const q = req.query as { websiteId?: string; status?: string; kind?: string; limit?: string; offset?: string };
    if (q.websiteId) await visibleWebsite(req, q.websiteId, 'website.view');
    return platform.operations.list({ websiteId: q.websiteId, status: q.status, kind: q.kind, limit: Number(q.limit) || 50, offset: Number(q.offset) || 0 });
  });

  app.get('/api/operations/:id', async (req) => {
    await req.authRequired();
    const { id } = req.params as { id: string };
    const r = await platform.operations.get(id);
    if (!r) throw notFound('Operation', id);
    if (r.operation.websiteId) await visibleWebsite(req, r.operation.websiteId, 'website.view');
    return r;
  });

  /** Helper: run an async operation in the background and return 202 with the operation id. */
  function runOperation(req: FastifyRequest, reply: FastifyReply, input: { kind: string; websiteId: string; perm: Permission; input?: Record<string, unknown>; idempotencyKey?: string | null }, work: (opId: string) => Promise<unknown>) {
    const start = async () => {
      const op = await platform.operations.create({ kind: input.kind, websiteId: input.websiteId, input: input.input ?? {}, requestedBy: req.principal?.userId ?? null, idempotencyKey: input.idempotencyKey ?? null });
      if (op.status === 'succeeded' || op.status === 'failed' || op.status === 'running') {
        // Idempotent replay: return the existing operation instead of starting duplicate work.
        return op;
      }
      void (async () => {
        try {
          await platform.operations.advance(op.id, { stage: 'queued', progress: 2, message: 'Starting' });
          const result = await work(op.id);
          if (result !== undefined) await platform.operations.succeed(op.id, result, 'Completed');
        } catch (e) {
          await platform.operations.fail(op.id, e);
        }
      })();
      return op;
    };
    return start().then((op) => reply.code(202).send({ operation_id: op.id, status: op.status, stage: op.stage, website_id: input.websiteId }));
  }

  app.post('/api/websites/:id/generate', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { p } = await visibleWebsite(req, id, 'website.generate');
    const body = (req.body ?? {}) as { blueprintVersion?: number };
    const idem = (req.headers['idempotency-key'] as string | undefined) ?? null;
    await platform.audit.log({ actorId: p.userId, actorEmail: p.email, action: 'website.generate', targetType: 'website', targetId: id });
    return runOperation(req, reply, { kind: 'website.generate', websiteId: id, perm: 'website.generate', input: { blueprintVersion: body.blueprintVersion }, idempotencyKey: idem }, async (opId) => {
      const gen = await platform.pipeline.generate({ websiteId: id, blueprintVersion: body.blueprintVersion, opId });
      return { revisionId: gen.revision.id, revisionNumber: gen.revision.revisionNumber, files: gen.plan.components.length + gen.plan.modules.length + gen.plan.schemas.length + gen.plan.migrations.length };
    });
  });

  app.post('/api/websites/:id/preview', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { p } = await visibleWebsite(req, id, 'website.preview');
    const body = (req.body ?? {}) as { revisionId?: string };
    await platform.audit.log({ actorId: p.userId, actorEmail: p.email, action: 'website.preview.start', targetType: 'website', targetId: id });
    return runOperation(req, reply, { kind: 'website.preview.start', websiteId: id, perm: 'website.preview', input: { revisionId: body.revisionId } }, async (opId) => {
      const info = await platform.pipeline.buildAndStartPreview({ websiteId: id, revisionId: body.revisionId, opId });
      return { previewId: info.preview.id, revision: info.revisionNumber, port: info.port, urlPath: info.urlPath, expiresAt: info.preview.expiresAt };
    });
  });

  app.post('/api/websites/:id/preview/stop', async (req, reply) => {
    const { id } = req.params as { id: string };
    await visibleWebsite(req, id, 'website.preview');
    const op = await platform.operations.create({ kind: 'website.preview.stop', websiteId: id, requestedBy: req.principal?.userId ?? null });
    const stopped = await platform.pipeline.stopPreview(id);
    await platform.operations.succeed(op.id, { stopped }, stopped ? 'Preview stopped' : 'No active preview');
    return { operation_id: op.id, stopped };
  });

  app.get('/api/websites/:id/preview', async (req) => {
    const { id } = req.params as { id: string };
    await visibleWebsite(req, id, 'website.view');
    const preview = await platform.previews.findActiveForWebsite(id);
    if (!preview) return { preview: null };
    return { preview: { id: preview.id, status: preview.status, revisionId: preview.revisionId, port: preview.port, expiresAt: preview.expiresAt, url: preview.status === 'ready' ? platform.previewUrl(preview.id, id, preview.expiresAt) : null } };
  });

  app.post('/api/websites/:id/deploy', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { p } = await visibleWebsite(req, id, 'website.deploy');
    const body = (req.body ?? {}) as { revisionId?: string };
    const idem = (req.headers['idempotency-key'] as string | undefined) ?? null;
    await platform.audit.log({ actorId: p.userId, actorEmail: p.email, action: 'website.deploy', targetType: 'website', targetId: id });
    return runOperation(req, reply, { kind: 'website.deploy', websiteId: id, perm: 'website.deploy', input: { revisionId: body.revisionId }, idempotencyKey: idem }, async (opId) => {
      const r = await platform.pipeline.deploy({ websiteId: id, revisionId: body.revisionId, opId });
      return { deploymentId: r.deployment.id, port: r.deployment.port, url: r.url };
    });
  });

  app.post('/api/websites/:id/stop', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { p } = await visibleWebsite(req, id, 'website.stop');
    const op = await platform.operations.create({ kind: 'website.stop', websiteId: id, requestedBy: p.userId });
    try { await platform.operations.advance(op.id, { stage: 'deploying', progress: 30, message: 'Stopping deployment' }); await platform.pipeline.stopWebsite(id, op.id); }
    catch (e) { await platform.operations.fail(op.id, e); throw e; }
    await platform.audit.log({ actorId: p.userId, actorEmail: p.email, action: 'website.stop', targetType: 'website', targetId: id });
    return { operation_id: op.id, status: 'succeeded' };
  });

  app.post('/api/websites/:id/restart', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { p } = await visibleWebsite(req, id, 'website.restart');
    return runOperation(req, reply, { kind: 'website.restart', websiteId: id, perm: 'website.restart' }, async (opId) => {
      await platform.pipeline.restartWebsite(id, opId);
      return { restarted: true };
    });
  });

  app.post('/api/websites/:id/rollback', async (req, reply) => {
    const { id } = req.params as { id: string };
    await visibleWebsite(req, id, 'website.rollback');
    const body = (req.body ?? {}) as { targetRevisionId?: string };
    return runOperation(req, reply, { kind: 'website.rollback', websiteId: id, perm: 'website.rollback', input: body }, async (opId) => {
      await platform.pipeline.rollback(id, body.targetRevisionId, opId);
      return { rolledBack: true };
    });
  });

  app.get('/api/websites/:id/logs', async (req) => {
    const { id } = req.params as { id: string };
    await visibleWebsite(req, id, 'website.logs');
    const q = req.query as { type?: string };
    const rev = await platform.revisions.latest(id);
    const dep = await platform.deployments.activeForWebsite(id);
    const result: Record<string, unknown> = { build: rev?.buildLogs ?? '', buildError: rev?.error ?? null, runtime: dep?.logsExcerpt ?? '', deploymentError: dep?.error ?? null };
    if (!q.type || q.type === 'runtime') {
      if (dep?.containerName) {
        const { dockerManager } = await import('@webfactory/core');
        result.live = await dockerManager(config).logs(dep.containerName, 150).catch(() => '');
      }
    }
    return result;
  });

  app.get('/api/websites/:id/revisions', async (req) => {
    const { id } = req.params as { id: string };
    await visibleWebsite(req, id, 'website.view');
    const list = await platform.revisions.list(id);
    return { items: list.map((r) => ({ id: r.id, revisionNumber: r.revisionNumber, blueprintVersion: r.blueprintVersion, buildState: r.buildState, imageRef: r.imageRef, forDesktop: r.sourceRef, createdAt: r.createdAt, error: r.error })) };
  });

  app.get('/api/websites/:id/deployments', async (req) => {
    const { id } = req.params as { id: string };
    await visibleWebsite(req, id, 'website.view');
    const list = await platform.deployments.listForWebsite(id);
    return { items: list.map((d) => ({ id: d.id, revisionId: d.revisionId, status: d.status, healthState: d.healthState, port: d.port, containerName: d.containerName, isActive: d.isActive, startedAt: d.startedAt, stoppedAt: d.stoppedAt, createdAt: d.createdAt, error: d.error })) };
  });

  // ── members ─────────────────────────────────────────────────────────────────
  app.get('/api/websites/:id/members', async (req) => {
    const { id } = req.params as { id: string };
    await visibleWebsite(req, id, 'website.view');
    const list = await (await import('@webfactory/db')).membershipsRepo(pool).listForWebsite(id);
    return { items: list.map((m) => ({ userId: m.userId, email: m.email, name: m.name, role: m.role, createdAt: m.createdAt })) };
  });

  app.post('/api/websites/:id/members', async (req) => {
    const { id } = req.params as { id: string };
    const { p } = await visibleWebsite(req, id, 'website.members.manage');
    const body = z.object({ email: z.string().email(), role: z.enum(WEBSITE_ROLES) }).safeParse(req.body);
    if (!body.success) throw validationError('Provide an existing user email and a role');
    const target = await platform.users.findByEmail(body.data.email);
    if (!target) throw notFound('User with email ' + body.data.email);
    const m = await (await import('@webfactory/db')).membershipsRepo(pool).upsert(id, target.id, body.data.role);
    await platform.audit.log({ actorId: p.userId, actorEmail: p.email, action: 'website.members.add', targetType: 'website', targetId: id, metadata: { userId: target.id, role: body.data.role } });
    return { member: m };
  });

  app.delete('/api/websites/:id/members/:userId', async (req) => {
    const { id, userId } = req.params as { id: string; userId: string };
    const { p } = await visibleWebsite(req, id, 'website.members.manage');
    const ok = await (await import('@webfactory/db')).membershipsRepo(pool).remove(id, userId);
    await platform.audit.log({ actorId: p.userId, actorEmail: p.email, action: 'website.members.remove', targetType: 'website', targetId: id, metadata: { userId } });
    return { ok };
  });

  // ── publish (explicit approval) ─────────────────────────────────────────────
  app.post('/api/websites/:id/publish', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { p, website } = await visibleWebsite(req, id, 'website.publish');
    const body = z.object({ hostname: z.string().min(4).max(253), approvalRef: z.string().max(200).optional(), approve: z.boolean().optional() }).safeParse(req.body);
    if (!body.success) throw validationError('hostname is required');
    const dep = await platform.deployments.activeForWebsite(id);
    if (!dep?.port) throw new AppError('DEPLOYMENT_FAILED', 'Deploy the website before publishing it', 409);
    const existingForHost = await platform.routes.findByHostname(body.data.hostname.trim().toLowerCase());
    const hostname = await platform.cloudflare.validateHostname(body.data.hostname, existingForHost && existingForHost.websiteId === id ? existingForHost.id : undefined);
    // Record the domain on the blueprint version for traceability (without creating a new version).
    const reqRoute = await platform.cloudflare.request({ websiteId: id, deploymentId: dep.id, hostname, port: dep.port, approveNow: body.data.approve === true, approvalRef: body.data.approvalRef ?? null });
    await platform.audit.log({ actorId: p.userId, actorEmail: p.email, action: 'website.publish.request', targetType: 'website', targetId: id, metadata: { hostname, routeId: reqRoute.route.id } });
    if (config.cloudflare.requireApproval && !body.data.approve) {
      const op = await platform.operations.create({ kind: 'website.publish', websiteId: id, deploymentId: dep.id, stage: 'publishing', status: 'awaiting_approval', approvalRequired: true, message: `Awaiting approval to publish ${hostname}`, input: { hostname, routeId: reqRoute.route.id }, requestedBy: p.userId });
      await platform.operations.advance(op.id, { stage: 'publishing', status: 'awaiting_approval', progress: 60, message: `Awaiting approval to publish ${hostname}`, data: { routeId: reqRoute.route.id, hostname } });
      return reply.code(202).send({ status: 'awaiting_approval', operation_id: op.id, routeId: reqRoute.route.id, hostname, approval_required: true, message: `Publishing ${hostname} requires explicit approval. Call POST /api/routes/${reqRoute.route.id}/approve with an approval reference.` });
    }
    // Approval supplied inline (or policy allows auto-publish): publish now.
    const op = await platform.operations.create({ kind: 'website.publish', websiteId: id, deploymentId: dep.id, input: { hostname, routeId: reqRoute.route.id }, requestedBy: p.userId });
    void (async () => {
      try {
        await platform.operations.advance(op.id, { stage: 'publishing', progress: 60, message: `Publishing ${hostname} via Cloudflare Tunnel` });
        const published = await platform.cloudflare.approve(reqRoute.route.id, body.data.approvalRef ?? `policy:${p.email ?? p.userId}`);
        await platform.websites.update(id, { status: 'published' });
        await platform.operations.succeed(op.id, { routeId: published.id, hostname: published.hostname, url: `https://${published.hostname}`, state: published.state }, `Published at https://${published.hostname}`);
      } catch (e) { await platform.operations.fail(op.id, e); }
    })();
    return reply.code(202).send({ status: 'accepted', operation_id: op.id, routeId: reqRoute.route.id, hostname });
  });

  app.get('/api/routes', async (req) => {
    await req.requirePerm('routes.manage');
    const list = await platform.routes.listAll();
    const sites = await platform.websites.list({ limit: 200 });
    const names = new Map(sites.items.map((w) => [w.id, w.name]));
    return { items: list.map((r) => ({ ...r, websiteName: names.get(r.websiteId) ?? null })), cloudflare: { enabled: config.cloudflare.enabled, requireApproval: config.cloudflare.requireApproval, baseDomains: config.cloudflare.baseDomains } };
  });

  app.get('/api/routes/:id', async (req) => {
    await req.requirePerm('routes.manage');
    const { id } = req.params as { id: string };
    return platform.cloudflare.status(id);
  });

  app.post('/api/routes/:id/approve', async (req, reply) => {
    const { id } = req.params as { id: string };
    const p = await req.requirePerm('website.publish');
    const body = z.object({ approvalRef: z.string().trim().min(1).max(200).default('manual-approval') }).safeParse(req.body ?? {});
    if (!body.success) throw validationError('approvalRef is required');
    const route = await platform.routes.findById(id);
    if (!route) throw notFound('Route', id);
    let approveOp = await platform.operations.findByIdempotencyKey(`approve:${id}`);
    if (!approveOp) {
      // Reuse the publish operation that is awaiting approval for this route, if there is one.
      const pending = await platform.pool.query<{ id: string }>(
        `SELECT id FROM operations WHERE kind = 'website.publish' AND status = 'awaiting_approval' AND input->>'routeId' = $1 ORDER BY created_at DESC LIMIT 1`,
        [id],
      );
      if (pending.rows[0]) {
        await platform.pool.query(`UPDATE operations SET idempotency_key = $2 WHERE id = $1 AND idempotency_key IS NULL`, [pending.rows[0].id, `approve:${id}`]).catch(() => undefined);
        approveOp = await platform.operations.findById(pending.rows[0].id);
      }
    }
    if (approveOp) {
      await platform.operations.approve(approveOp.id, p.userId);
      // continue in background
      void (async () => {
        try {
          const published = await platform.cloudflare.approve(id, body.data.approvalRef);
          await platform.websites.update(route.websiteId, { status: 'published' });
          await platform.operations.succeed(approveOp.id, { hostname: published.hostname, url: `https://${published.hostname}`, state: published.state }, `Published at https://${published.hostname}`);
        } catch (e) { await platform.operations.fail(approveOp.id, e); }
      })();
      return reply.code(202).send({ status: 'accepted', operation_id: approveOp.id, routeId: id });
    }
    const op = await platform.operations.create({ kind: 'website.publish', websiteId: route.websiteId, deploymentId: route.deploymentId, input: { routeId: id, hostname: route.hostname, approvalRef: body.data.approvalRef }, idempotencyKey: `approve:${id}`, requestedBy: p.userId });
    void (async () => {
      try {
        await platform.operations.advance(op.id, { stage: 'publishing', progress: 60, message: `Publishing ${route.hostname} via Cloudflare Tunnel` });
        const published = await platform.cloudflare.approve(id, body.data.approvalRef);
        await platform.websites.update(route.websiteId, { status: 'published' });
        await platform.operations.succeed(op.id, { hostname: published.hostname, url: `https://${published.hostname}`, state: published.state }, `Published at https://${published.hostname}`);
      } catch (e) { await platform.operations.fail(op.id, e); }
    })();
    await platform.audit.log({ actorId: p.userId, actorEmail: p.email, action: 'route.approve', targetType: 'route', targetId: id, metadata: { approvalRef: body.data.approvalRef } });
    return reply.code(202).send({ status: 'accepted', operation_id: op.id, routeId: id });
  });

  app.post('/api/routes/:id/unpublish', async (req, reply) => {
    const { id } = req.params as { id: string };
    const p = await req.requirePerm('website.publish');
    const route = await platform.routes.findById(id);
    if (!route) throw notFound('Route', id);
    const op = await platform.operations.create({ kind: 'website.unpublish', websiteId: route.websiteId, input: { routeId: id }, requestedBy: p.userId });
    void (async () => {
      try {
        await platform.operations.advance(op.id, { stage: 'unpublishing', progress: 50, message: `Removing public route ${route.hostname}` });
        const r = await platform.cloudflare.unpublish(id);
        const active = (await platform.routes.listForWebsite(route.websiteId)).some((x) => x.state === 'active');
        if (!active) await platform.websites.update(route.websiteId, { status: 'healthy' });
        await platform.operations.succeed(op.id, { hostname: r.hostname, state: r.state }, `Unpublished ${r.hostname}`);
      } catch (e) { await platform.operations.fail(op.id, e); }
    })();
    await platform.audit.log({ actorId: p.userId, actorEmail: p.email, action: 'route.unpublish', targetType: 'route', targetId: id });
    return reply.code(202).send({ status: 'accepted', operation_id: op.id, routeId: id });
  });

  app.post('/api/routes/reconcile', async (req) => {
    const p = await req.requirePerm('routes.manage');
    const body = (req.body ?? {}) as { fix?: boolean };
    const result = await platform.cloudflare.reconcile(body.fix === true);
    await platform.audit.log({ actorId: p.userId, actorEmail: p.email, action: 'route.reconcile', metadata: { drift: result.drift.length, fixed: result.fixed } });
    return result;
  });

  // ── ports & settings ────────────────────────────────────────────────────────
  app.get('/api/ports', async (req) => {
    await req.requirePerm('ports.manage');
    const [active, reserved, utilization] = await Promise.all([platform.ports.active(), platform.ports.getReserved(), platform.ports.utilization()]);
    const sites = await platform.websites.list({ limit: 200 });
    const names = new Map(sites.items.map((w) => [w.id, w.name]));
    return { range: { start: config.portRangeStart, end: config.portRangeEnd }, reservations: active.map((r) => ({ ...r, websiteName: r.websiteId ? names.get(r.websiteId) ?? null : null })), reservedPorts: reserved, utilization };
  });

  app.put('/api/ports/reserved', async (req) => {
    const p = await req.requirePerm('ports.manage');
    const body = z.object({ ports: z.array(z.number().int().min(1).max(65535)).max(500) }).safeParse(req.body);
    if (!body.success) throw validationError('ports must be an array of port numbers');
    const saved = await platform.ports.setReserved(body.data.ports, p.userId);
    await platform.audit.log({ actorId: p.userId, actorEmail: p.email, action: 'ports.update_reserved', metadata: { ports: saved } });
    return { reservedPorts: saved };
  });

  app.get('/api/settings', async (req) => {
    await req.requirePerm('platform.manage');
    return {
      ports: { rangeStart: config.portRangeStart, rangeEnd: config.portRangeEnd, reserved: await platform.ports.getReserved() },
      cloudflare: { enabled: config.cloudflare.enabled, configured: !!(config.cloudflare.apiToken && config.cloudflare.accountId && config.cloudflare.tunnelId), requireApproval: config.cloudflare.requireApproval, baseDomains: config.cloudflare.baseDomains, zoneConfigured: !!config.cloudflare.zoneId },
      docker: { enabled: config.docker.enabled, network: config.docker.network },
      preview: { mode: config.preview.mode, ttlMinutes: config.preview.ttlMinutes },
      ai: { provider: config.ai.provider },
    };
  });

  app.get('/api/audit', async (req) => {
    await req.requirePerm('platform.view_audit');
    return { items: await platform.audit.list(200) };
  });

  // ── dashboard ───────────────────────────────────────────────────────────────
  app.get('/api/dashboard', async (req) => {
    await req.authRequired();
    const stats = await platform.dashboardStats();
    // enrich recent websites with port + hostname
    const activeDeps = await platform.deployments.listActive();
    const portBySite = new Map(activeDeps.map((d) => [d.websiteId, d.port]));
    const routesAll = await platform.routes.listAll();
    const routeBySite = new Map(routesAll.filter((r) => r.state === 'active').map((r) => [r.websiteId, r.hostname]));
    stats.recentWebsites = stats.recentWebsites.map((w) => ({ ...w, port: portBySite.get(w.id) ?? null, hostname: routeBySite.get(w.id) ?? null }));
    return stats;
  });

  // ── registries ──────────────────────────────────────────────────────────────
  app.get('/api/registries/components', async (req) => {
    await req.authRequired();
    const { searchComponents, COMPONENT_MANIFESTS } = await import('@webfactory/registry-components');
    const q = req.query as { category?: string; query?: string };
    const items = q.category || q.query ? searchComponents(q) : COMPONENT_MANIFESTS;
    return { items: items.map((c) => ({ name: c.name, version: c.version, title: c.title, category: c.category, description: c.description, variants: c.variants, props: c.props, responsive: c.responsive, accessibility: c.accessibility, docs: c.docs, example: c.example, tags: c.tags })) };
  });

  app.get('/api/registries/modules', async (req) => {
    await req.authRequired();
    const { MODULE_MANIFESTS } = await import('@webfactory/registry-modules');
    return { items: MODULE_MANIFESTS.map((m) => ({ name: m.name, version: m.version, title: m.title, category: m.category, description: m.description, dependencies: m.dependencies, schemaPackages: m.schemaPackages, routes: m.routes, adminResources: m.adminResources.map((r) => ({ resource: r.resource, label: r.label })), docs: m.docs, tags: m.tags })) };
  });

  app.get('/api/registries/schemas', async (req) => {
    await req.authRequired();
    const { SCHEMA_PACKAGES } = await import('@webfactory/registry-schemas');
    return { items: SCHEMA_PACKAGES.map((s) => ({ name: s.name, version: s.version, title: s.title, description: s.description, dependencies: s.dependencies, entities: s.entities.map((e) => ({ name: e.name, table: e.table, fields: e.fields.length })), migrations: s.migrations.map((m) => ({ id: m.id, description: m.description, destructive: m.destructive })), docs: s.docs })) };
  });

  // ── templates ───────────────────────────────────────────────────────────────
  app.get('/api/templates', async (req) => {
    await req.authRequired();
    const { searchTemplates, TEMPLATE_CATEGORIES } = await import('@webfactory/blueprint');
    const q = req.query as { query?: string; category?: string; tags?: string };
    const items = searchTemplates({ query: q.query, category: q.category, tags: q.tags ? q.tags.split(',').filter(Boolean) : undefined });
    return { items, categories: TEMPLATE_CATEGORIES };
  });

  app.post('/api/templates/:id/use', async (req, reply) => {
    await req.requirePerm('website.create');
    const { id } = req.params as { id: string };
    const { getTemplate } = await import('@webfactory/blueprint');
    const tpl = getTemplate(id);
    if (!tpl) throw notFound('Template', id);
    const body = (req.body ?? {}) as { name?: string; slug?: string; overrides?: Record<string, unknown> };
    const result = await platform.createWebsite({ name: body.name, slug: body.slug, templateId: id, intent: `Create a ${tpl.category} website called ${body.name ?? tpl.title}`, blueprint: undefined }, req.principal);
    await platform.audit.log({ actorId: req.principal?.userId, actorEmail: req.principal?.email, action: 'template.use', targetType: 'template', targetId: id, metadata: { websiteId: result.website.id } });
    return reply.code(201).send({ website: result.website, blueprintVersion: result.blueprint.version, issues: result.blueprint.issues, templateId: id, templateVersion: tpl.version });
  });

  // ── preview gateway (authenticated reverse proxy to the preview container) ──
  // URL: /preview/:previewId/:token/*  → proxies to 127.0.0.1:<port>/*
  // The HMAC token carries expiry; the preview row must be live.
  app.all('/preview/:previewId/:token', async (req, reply) => proxyPreview(req, reply, ''));
  app.all('/preview/:previewId/:token/*', async (req, reply) => {
    const params = req.params as { previewId: string; token: string; '*': string };
    return proxyPreview(req, reply, params['*'] ?? '');
  });

  async function proxyPreview(req: FastifyRequest, reply: FastifyReply, rest: string) {
    const params = req.params as { previewId: string; token: string };
    const { previewId, token } = params;
    // Token format from previewUrl(): `<previewId>.<exp>.<sig>` — verify with the shared secret.
    const verified = platform.verifyPreviewToken(config.sessionSecret, token);
    if (!verified || verified.previewId !== previewId) throw new AppError('PREVIEW_EXPIRED', 'Preview link is invalid or has expired', 401);
    const preview = await platform.previews.findById(previewId);
    if (!preview || preview.status !== 'ready' || new Date(preview.expiresAt).getTime() < Date.now()) throw new AppError('PREVIEW_EXPIRED', 'Preview is no longer available', 404);
    if (!preview.port) throw new AppError('PREVIEW_FAILED', 'Preview has no port', 500);
    // Build upstream URL preserving query string.
    const qIndex = req.raw.url?.indexOf('?') ?? -1;
    const search = qIndex >= 0 ? req.raw.url!.slice(qIndex) : '';
    const upstreamPath = '/' + rest.replace(/^\/+/, '');
    const viaContainer = config.siteAccessMode === 'container' && preview.containerName && !preview.containerName.startsWith('local-');
    const upstreamHost = viaContainer ? `${preview.containerName}:3000` : `${config.siteAccessHost}:${preview.port}`;
    const upstream = `http://${upstreamHost}${upstreamPath}${search}`;
    const headers: Record<string, string> = {};
    for (const h of ['accept', 'content-type', 'cookie', 'user-agent', 'accept-language', 'x-requested-with']) {
      const v = req.headers[h];
      if (typeof v === 'string') headers[h] = v;
    }
    headers.host = upstreamHost;
    let body: Buffer | undefined;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      body = typeof req.body === 'string' ? Buffer.from(req.body) : Buffer.isBuffer(req.body) ? req.body : req.body ? Buffer.from(JSON.stringify(req.body)) : undefined;
      if (body && !headers['content-type']) headers['content-type'] = 'application/json';
    }
    let res: Response;
    try {
      res = await fetch(upstream, { method: req.method, headers, body: body as never, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
    } catch {
      return reply.code(502).type('text/html').send(`<!doctype html><html><body style="font-family:system-ui;padding:2rem;text-align:center"><h1>Preview unavailable</h1><p>The preview server is not responding. It may still be starting.</p><a href="">Retry</a></body></html>`);
    }
    reply.code(res.status);
    const skip = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'content-security-policy', 'x-frame-options']);
    res.headers.forEach((value, key) => { if (!skip.has(key.toLowerCase())) reply.header(key, value); });
    reply.header('X-Frame-Options', 'SAMEORIGIN');
    // Rewrite absolute redirects pointing at the upstream root so they stay under the preview gateway path.
    const loc = res.headers.get('location');
    if (loc && loc.startsWith('/') && !loc.startsWith('/preview/')) {
      reply.header('location', `/preview/${preview.id}/${token}${loc}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    return reply.send(buf);
  }

  return app;
}
