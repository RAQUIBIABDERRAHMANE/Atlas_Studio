import { createHmac, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import {
  AppError, newId, newOpaqueToken, hashToken, redactString,
  type Blueprint, type OperationStage, type ResolvedPlan, type WebsiteStatus,
} from '@webfactory/shared';
import type { DbPool, PlatformConfig } from '@webfactory/db';
import {
  blueprintsRepo, deploymentsRepo, previewsRepo, revisionsRepo, websitesRepo, routesRepo,
  type DeploymentRecord, type PreviewRecord, type RevisionRecord, type WebsiteRecord,
} from '@webfactory/db';
import { resolveBlueprint, packageLockFromPlan, validateBlueprint } from '@webfactory/blueprint';
import { generateWorkspace, WorkspaceWriter } from '@webfactory/generator';
import { portsService, siteDbService, type PortsService } from './ports.js';
import { dockerManager, type DockerManager } from './docker.js';
import { operationsService, type OperationsService } from './operations.js';

export interface PipelineDeps {
  pool: DbPool;
  config: PlatformConfig;
  ports?: PortsService;
  docker?: DockerManager;
  operations?: OperationsService;
  /** Override the workspace root (tests). Defaults to config.workspacesDir. */
  workspacesDir?: string;
  /** Injectable build step for tests: runs `npm install && npm run build` in the workspace. */
  buildRunner?: (ctx: BuildContext) => Promise<{ ok: boolean; logs: string }>;
  /** Injectable health poller for tests. */
  healthPoll?: (port: number, timeoutMs: number) => Promise<boolean>;
}

export interface BuildContext {
  workspaceDir: string;
  revisionNumber: number;
  slug: string;
  onLine?: (line: string) => void;
  /** Extra environment variables for the build (e.g. NEXT_BASE_PATH for preview builds). */
  env?: Record<string, string>;
}

export interface PreviewInfo {
  preview: PreviewRecord;
  urlPath: string; // relative to the platform API origin (proxied)
  token: string;
  port: number | null;
  revisionNumber: number | null;
}

/** HMAC token for the preview gateway. Token format: `<previewId>.<sig>`, verified against SESSION_SECRET. */
export function signPreviewToken(secret: string, previewId: string, _websiteId: string, exp: number): string {
  const sig = createHmac('sha256', secret).update(`${previewId}.${exp}`).digest('base64url');
  return `${previewId}.${exp}.${sig}`;
}
export function verifyPreviewToken(secret: string, token: string): { previewId: string; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [previewId, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!previewId || !Number.isFinite(exp) || Date.now() > exp) return null;
  const expected = createHmac('sha256', secret).update(`${previewId}.${exp}`).digest('base64url');
  const a = Buffer.from(sig!);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return { previewId, exp };
}

export function pipelineService(deps: PipelineDeps) {
  const { pool, config } = deps;
  const websites = websitesRepo(pool);
  const blueprints = blueprintsRepo(pool);
  const revisions = revisionsRepo(pool);
  const deployments = deploymentsRepo(pool);
  const previews = previewsRepo(pool);
  const ports = deps.ports ?? portsService({ pool, config });
  const docker = deps.docker ?? dockerManager(config);
  const ops = deps.operations ?? operationsService(pool);
  const sitedb = siteDbService({ pool, provisionPool: pool, config });
  const workspacesRoot = deps.workspacesDir ?? config.workspacesDir;

  // ── helpers ───────────────────────────────────────────────────────────────
  function workspaceDir(siteId: string, revisionId: string): string {
    return join(workspacesRoot, siteId, revisionId);
  }

  /** Resolve a revision's workspace directory from its sourceRef (normalizes legacy Windows separators). */
  function revisionDir(sourceRef: string): string {
    return join(workspacesRoot, sourceRef.replace(/\\/g, '/'));
  }

  async function setStatus(websiteId: string, status: WebsiteStatus): Promise<void> {
    await websites.update(websiteId, { status });
  }

  async function siteDbCredentials(website: WebsiteRecord) {
    const creds = await sitedb.ensure(website.id, website.slug);
    return creds;
  }

  /** Real local build: npm install + next build in the workspace (used for previews and validation). */
  async function localBuild(ctx: BuildContext): Promise<{ ok: boolean; logs: string }> {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execFileAsync = promisify(execFile);
    const run = async (cmd: string, args: string[], timeout: number) => {
      try {
        const { stdout, stderr } = await execFileAsync(cmd, args, { cwd: ctx.workspaceDir, timeout, maxBuffer: 64 * 1024 * 1024, windowsHide: true, env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', CI: '1', ...(ctx.env ?? {}) }, shell: process.platform === 'win32' });
        return { ok: true, out: `${stdout}\n${stderr}` };
      } catch (e) {
        const err = e as { stdout?: string; stderr?: string; message?: string };
        return { ok: false, out: `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}` };
      }
    };
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    if (!existsSync(join(ctx.workspaceDir, 'node_modules', 'next'))) {
      const install = await run(npm, ['install', '--no-audit', '--no-fund', '--loglevel=error'], 10 * 60_000);
      if (!install.ok) return { ok: false, logs: redactString(install.out).slice(-12_000) };
    }
    const build = await run(npm, ['run', 'build'], 10 * 60_000);
    return { ok: build.ok, logs: redactString(build.out).slice(-12_000) };
  }

  function readLog(file: string): string {
    try { return redactString(readFileSync(file, 'utf8')).slice(-4000); } catch { return ''; }
  }

  /** URL the control plane uses to reach a site's health endpoint (host-published port, or container name on the docker network). */
  function siteHealthUrl(port: number, containerName?: string | null): string {
    if (config.siteAccessMode === 'container' && containerName && !containerName.startsWith('local-')) return `http://${containerName}:3000/api/health`;
    return `http://${config.siteAccessHost}:${port}/api/health`;
  }

  async function waitForHealth(port: number, timeoutMs = 60_000, containerName?: string | null): Promise<boolean> {
    const url = siteHealthUrl(port, containerName);
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(2500) });
        if (res.ok) return true;
      } catch { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 1000));
    }
    return false;
  }

  /** Spawn the generated server directly with tsx (local preview mode — no Docker required). No shell: args are an array. */
  function spawnLocalSite(args: { workspaceDir: string; port: number; databaseUrl: string; sessionSecret: string; nodeEnv: 'production' | 'development'; logFile: string; extraEnv?: Record<string, string> }): { pid: number } {
    const tsxCli = join(args.workspaceDir, 'node_modules', 'tsx', 'dist', 'cli.mjs');
    const useTsxCli = existsSync(tsxCli);
    const cmd = useTsxCli ? process.execPath : 'npx';
    const cmdArgs = useTsxCli ? [tsxCli, 'server/index.ts'] : ['tsx', 'server/index.ts'];
    const logFd = openSync(args.logFile, 'a');
    const child = spawn(cmd, cmdArgs, {
      cwd: args.workspaceDir,
      detached: true,
      stdio: ['ignore', logFd, logFd],
      shell: false,
      windowsHide: true,
      env: { ...process.env, PORT: String(args.port), HOSTNAME: '127.0.0.1', DATABASE_URL: args.databaseUrl, SESSION_SECRET: args.sessionSecret, NODE_ENV: args.nodeEnv, NEXT_TELEMETRY_DISABLED: '1', ...(args.extraEnv ?? {}) },
    });
    child.unref();
    closeSync(logFd);
    return { pid: child.pid ?? 0 };
  }

  async function killPid(pid: number): Promise<void> {
    if (!pid || pid <= 0) return;
    try {
      if (process.platform === 'win32') {
        const { execFile } = await import('node:child_process');
        await new Promise<void>((resolve) => execFile('taskkill', ['/F', '/T', '/PID', String(pid)], { windowsHide: true }, () => resolve()));
      } else {
        process.kill(-pid, 'SIGTERM');
        await new Promise((r) => setTimeout(r, 1500));
        try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ }
      }
    } catch { /* already dead */ }
  }

  // ── generate: blueprint → workspace source ────────────────────────────────
  async function generate(input: { websiteId: string; blueprintVersion?: number; opId: string }): Promise<{ revision: RevisionRecord; plan: ResolvedPlan; blueprint: Blueprint }> {
    const website = await websites.findById(input.websiteId);
    if (!website) throw new AppError('NOT_FOUND', `Website '${input.websiteId}' was not found`, 404);
    const bpRec = input.blueprintVersion ? await blueprints.findByVersion(website.id, input.blueprintVersion) : await blueprints.latest(website.id);
    if (!bpRec) throw new AppError('BLUEPRINT_INVALID', 'No blueprint exists for this website', 422);
    const validation = validateBlueprint(bpRec.blueprint);
    if (!validation.valid || !validation.blueprint) throw new AppError('BLUEPRINT_INVALID', `Blueprint is invalid: ${validation.issues.filter((i) => i.severity === 'error').slice(0, 3).map((i) => i.message).join('; ')}`, 422, { issues: validation.issues });
    const bp = validation.blueprint;

    await setStatus(website.id, 'generating');
    await ops.advance(input.opId, { stage: 'blueprint_created', progress: 8, message: `Blueprint v${bpRec.version} validated` });

    const plan = resolveBlueprint(bp);
    await ops.advance(input.opId, { stage: 'components_resolved', progress: 18, message: `Resolved ${plan.components.length} reusable components`, data: { components: plan.components.map((c) => c.name) } });
    await ops.advance(input.opId, { stage: 'modules_resolved', progress: 28, message: `Resolved ${plan.modules.length} backend modules`, data: { modules: plan.modules.map((m) => m.name) } });
    await ops.advance(input.opId, { stage: 'database_resolved', progress: 36, message: `Resolved ${plan.schemas.length} schema packages (${plan.entities.length} entities)`, data: { schemas: plan.schemas.map((s) => s.name) } });

    // Provision DB (isolated per website) before writing config.
    const dbCreds = await siteDbCredentials(website);
    await ops.advance(input.opId, { stage: 'database_resolved', progress: 40, message: `Database ${dbCreds.dbName} ready (isolated role ${dbCreds.roleName})` });

    const rev = await revisions.create({ id: newId('revision'), websiteId: website.id, blueprintVersion: bpRec.version, sourceRef: '', generatedManifest: {}, packageLock: packageLockFromPlan(plan) });
    const dir = workspaceDir(website.id, rev.id);
    // sourceRef is a portable POSIX-style path relative to workspacesRoot (works across host OSes and containers).
    await revisions.update(rev.id, { sourceRef: `${website.id}/${rev.id}` });

    const w = new WorkspaceWriter(dir);
    generateWorkspace(w, bp, plan);
    await ops.advance(input.opId, { stage: 'frontend_generated', progress: 48, message: `Generated ${bp.pages.length} page(s) using ${plan.components.length} registry components` });
    await ops.advance(input.opId, { stage: 'backend_generated', progress: 56, message: `Generated Fastify API with ${plan.modules.length} module(s) and ${plan.adminResources.length} admin resource(s)` });
    await ops.advance(input.opId, { stage: 'migrations_generated', progress: 62, message: `Generated ${plan.migrations.length} SQL migration(s)` });

    // Run migrations directly against the site DB via the site role (real, tracked in _wf_migrations).
    const applied = await applyMigrations(dbCreds.url(config.siteDbHost, config.siteDbPort), plan);
    await sitedb.markMigrated(website.id, applied);
    await ops.advance(input.opId, { stage: 'admin_generated', progress: 68, message: `Admin dashboard generated (${plan.adminResources.map((r) => r.resource).join(', ') || 'none'})` });

    // Write files to disk only after everything succeeded so a failed generate doesn't leave partial source.
    w.flush();
    await revisions.update(rev.id, { buildState: 'generated', generatedManifest: { pages: bp.pages.map((p) => p.path), components: plan.components, modules: plan.modules, adminResources: plan.adminResources } });
    const updated = (await revisions.findById(rev.id))!;
    return { revision: updated, plan, blueprint: bp };
  }

  /** Apply the plan's SQL migrations in order to the given database (tracked in _wf_migrations). */
  async function applyMigrations(databaseUrl: string, plan: ResolvedPlan): Promise<string[]> {
    const pg = (await import('pg')).default;
    const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 10_000 });
    await client.connect();
    const applied: string[] = [];
    try {
      await client.query(`CREATE TABLE IF NOT EXISTS _wf_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
      const done = new Set((await client.query<{ id: string }>('SELECT id FROM _wf_migrations')).rows.map((r) => r.id));
      for (const m of plan.migrations) {
        if (done.has(m.id)) continue;
        await client.query('BEGIN');
        try {
          await client.query(m.sql);
          await client.query('INSERT INTO _wf_migrations (id) VALUES ($1)', [m.id]);
          await client.query('COMMIT');
          applied.push(m.id);
        } catch (e) {
          await client.query('ROLLBACK');
          throw new AppError('MIGRATION_FAILED', `Migration '${m.id}' failed: ${(e as Error).message}`, 500);
        }
      }
    } finally {
      await client.end();
    }
    return applied;
  }

  // ── preview ───────────────────────────────────────────────────────────────
  async function buildAndStartPreview(input: { websiteId: string; revisionId?: string; opId: string }): Promise<PreviewInfo> {
    const website = await websites.findById(input.websiteId);
    if (!website) throw new AppError('NOT_FOUND', `Website '${input.websiteId}' was not found`, 404);
    let rev = input.revisionId ? await revisions.findById(input.revisionId) : await revisions.latest(website.id);
    if (!rev) {
      const gen = await generate({ websiteId: website.id, opId: input.opId });
      rev = gen.revision;
    }
    if (!rev) throw new AppError('GENERATION_FAILED', 'No revision available to preview', 500);
    const dir = revisionDir(rev.sourceRef);
    const dbCreds = await siteDbCredentials(website);

    // Stop any previous preview for this website (latest revision wins).
    await stopActivePreview(website.id, input.opId, true);

    const previewId = newId('preview');
    const ttlMs = config.preview.ttlMinutes * 60 * 1000;
    const exp = Date.now() + ttlMs;
    const token = newOpaqueToken(24);
    const preview = await previews.create({ id: previewId, websiteId: website.id, revisionId: rev.id, operationId: input.opId, urlTokenHash: hashToken(token), expiresAt: new Date(exp), status: 'building' });
    await setStatus(website.id, 'preview_building');

    // The preview is served under the gateway path /preview/<previewId>/<relayToken>/ — the generated app is built
    // with that as its Next.js basePath so assets, links and /api calls all resolve through the gateway.
    const relayToken = signPreviewToken(config.sessionSecret, previewId, website.id, exp);
    const basePath = `/preview/${previewId}/${relayToken}`;
    const previewBuildEnv = { NEXT_BASE_PATH: basePath, NEXT_PUBLIC_BASE_PATH: basePath, NEXT_DIST_DIR: '.next-preview' };

    const sessionSecret = newOpaqueToken(24);
    let port: number | null = null;
    let containerName: string | null = null;
    let containerRef: string | null = null;
    let localLogFile: string | null = null;

    try {
      const dockerMode = config.preview.mode === 'docker' && (await docker.available()).available;
      const buildCtx = { workspaceDir: dir, revisionNumber: rev.revisionNumber, slug: website.slug, env: previewBuildEnv };
      const imageTag = `wf-preview-${website.slug}:r${rev.revisionNumber}`;

      // Build (preview build carries the base path; production builds don't)
      await ops.advance(input.opId, { stage: 'building', progress: 72, message: `Building revision ${rev.revisionNumber} (preview)` });
      let buildOk = true;
      let buildLogs = '';
      if (dockerMode) {
        // Docker image build performs the Next build with the preview base path — no local npm install/build needed.
        try {
          if (deps.buildRunner) { const r = await deps.buildRunner(buildCtx); buildOk = r.ok; buildLogs = r.logs; }
          else await docker.build({ contextDir: dir, tag: imageTag, buildArgs: { NEXT_BASE_PATH: basePath, NEXT_PUBLIC_BASE_PATH: basePath, NEXT_DIST_DIR: '.next-preview' } });
        } catch (e) { buildOk = false; buildLogs = redactString((e as Error).message); }
      } else {
        const buildRes = deps.buildRunner ? await deps.buildRunner(buildCtx) : await localBuild(buildCtx);
        buildOk = buildRes.ok; buildLogs = buildRes.logs;
      }
      // A preview build uses the preview base path / dist dir, so it does NOT count as the production build.
      await revisions.update(rev.id, { buildLogs: buildLogs.slice(-12_000), buildState: buildOk ? (rev.buildState === 'validated' ? 'validated' : 'generated') : 'failed', error: buildOk ? null : 'Build failed' });
      if (!buildOk) {
        await previews.update(preview.id, { status: 'failed', error: 'Build failed — see build logs' });
        throw new AppError('BUILD_FAILED', 'The generated application failed to build. Check the build logs for details.', 500, { logs: buildLogs.slice(-3000) });
      }

      // Port
      port = await ports.allocate({ purpose: 'preview', websiteId: website.id, previewId: preview.id, lease: { revisionId: rev.id } });

      // Start
      await ops.advance(input.opId, { stage: 'starting_preview', progress: 80, message: `Starting preview container on port ${port}` });
      if (dockerMode) {
        containerName = `wf-preview-${website.id.replace(/[^a-zA-Z0-9]/g, '').slice(-12)}`;
        containerRef = await docker.runContainer({
          name: containerName, image: imageTag, hostPort: port, containerPort: 3000,
          env: { DATABASE_URL: dbCreds.url(config.docker.dbHost, config.siteDbPort), SESSION_SECRET: sessionSecret, COOKIE_SECURE: 'false', SITE_URL: `http://localhost:${port}`, NODE_ENV: 'production', NEXT_BASE_PATH: basePath, NEXT_PUBLIC_BASE_PATH: basePath, NEXT_DIST_DIR: '.next-preview' },
          labels: { 'webfactory.role': 'preview', 'webfactory.website': website.id, 'webfactory.preview': preview.id },
        });
      } else {
        const logFile = join(dir, '.wf-preview.log');
        const child = spawnLocalSite({ workspaceDir: dir, port, databaseUrl: dbCreds.url(config.siteDbHost, config.siteDbPort), sessionSecret, nodeEnv: 'production', logFile, extraEnv: previewBuildEnv });
        containerRef = String(child.pid);
        containerName = `local-${child.pid}`;
        localLogFile = logFile;
      }
      await previews.update(preview.id, { containerRef, containerName, port, status: 'starting' });

      // Health
      await ops.advance(input.opId, { stage: 'health_check', progress: 90, message: 'Waiting for the preview to become healthy' });
      const healthy = deps.healthPoll ? await deps.healthPoll(port, 60_000) : await waitForHealth(port, 60_000, containerName);
      if (!healthy) {
        const logs = localLogFile ? readLog(localLogFile) : containerRef ? await docker.logs(containerRef, 80).catch(() => '') : '';
        await previews.update(preview.id, { status: 'failed', error: 'Health check failed' });
        throw new AppError('HEALTH_CHECK_FAILED', 'Preview did not become healthy in time', 500, logs ? { logs } : undefined);
      }
      const ready = (await previews.update(preview.id, { status: 'ready', startedAt: new Date().toISOString() }))!;
      await ports.markActive(port, null);
      // A ready preview must not downgrade a website that is already deployed/published.
      const currentSite = await websites.findById(website.id);
      if (currentSite && currentSite.status !== 'published' && currentSite.status !== 'healthy') await setStatus(website.id, 'preview_ready');
      await ops.advance(input.opId, { stage: 'health_check', progress: 96, message: 'Health check passed' });
      await ops.advance(input.opId, { stage: 'preview_ready', progress: 100, message: `Preview ready on revision ${rev.revisionNumber}`, data: { previewId: ready.id, revision: rev.revisionNumber, port } });

      return { preview: ready, urlPath: `${basePath}/`, token: relayToken, port, revisionNumber: rev.revisionNumber };
    } catch (e) {
      // Clean up partial resources.
      if (preview.status !== 'ready') {
        if (containerRef) { await docker.remove(containerRef).catch(() => undefined); }
        if (containerRef) { await killPid(Number(containerRef)).catch(() => undefined); }
        if (port) { await ports.release(port).catch(() => undefined); }
        await previews.update(preview.id, { status: 'failed', error: redactString((e as Error).message).slice(0, 500) });
        await setStatus(website.id, 'preview_ready').catch(() => undefined);
      }
      throw e;
    }
  }

  async function stopActivePreview(websiteId: string, opId?: string, silent = false): Promise<boolean> {
    const active = await previews.findActiveForWebsite(websiteId);
    if (!active) return false;
    await teardownPreview(active);
    if (opId && !silent) await ops.advance(opId, { stage: 'done', progress: 100, message: 'Preview stopped' });
    return true;
  }

  async function teardownPreview(p: PreviewRecord): Promise<void> {
    if (p.containerRef) {
      if (p.containerName?.startsWith('local-')) await killPid(Number(p.containerRef)).catch(() => undefined);
      else await docker.remove(p.containerRef).catch(() => undefined);
    }
    if (p.port) await ports.release(p.port).catch(() => undefined);
    await previews.update(p.id, { status: 'stopped', stoppedAt: new Date().toISOString() });
  }

  /** Cleanup expired or stale previews + preview containers (called on a timer and on demand). */
  async function cleanupPreviews(): Promise<number> {
    let n = 0;
    const expired = await previews.listExpired();
    for (const p of expired) { await teardownPreview(p); n++; }
    // Containers labelled preview that no longer match a live preview row → remove.
    if ((await docker.available()).available) {
      const containers = await docker.listByLabel('webfactory.role=preview');
      for (const c of containers) {
        const info = await docker.inspect(c.name);
        if (!info) continue;
        const live = await Promise.all((await pool.query<{ id: string }>(`SELECT id FROM previews WHERE container_name = $1 AND status IN ('building','starting','ready') AND expires_at > now()`, [info.name])).rows);
        if (live.length === 0) { await docker.remove(info.name).catch(() => undefined); n++; }
      }
    }
    return n;
  }

  // ── deploy ────────────────────────────────────────────────────────────────
  async function deploy(input: { websiteId: string; revisionId?: string; opId: string }): Promise<{ deployment: DeploymentRecord; url: string }> {
    const website = await websites.findById(input.websiteId);
    if (!website) throw new AppError('NOT_FOUND', `Website '${input.websiteId}' was not found`, 404);
    const rev = input.revisionId ? await revisions.findById(input.revisionId) : await revisions.latest(website.id);
    if (!rev) {
      const gen = await generate({ websiteId: website.id, opId: input.opId });
      return deploy({ ...input, revisionId: gen.revision.id });
    }
    if (rev.buildState === 'failed') throw new AppError('BUILD_FAILED', `Revision ${rev.revisionNumber} failed its build and cannot be deployed`, 422);
    const dir = revisionDir(rev.sourceRef);
    const dbCreds = await siteDbCredentials(website);

    await setStatus(website.id, 'deploying');
    const deployment = await deployments.create({ id: newId('deployment'), websiteId: website.id, revisionId: rev.id });
    let port: number | null = null;
    let containerName = `wf-site-${website.slug}`;
    let containerRef: string | null = null;

    try {
      // The production build happens inside the Docker image build (multi-stage Dockerfile: npm install → next build).
      // Allocate a port for the production deployment (reuse the website's active deployment port when redeploying).
      const existing = await deployments.activeForWebsite(website.id);
      let reused = false;
      if (existing?.port) {
        // Check the port is still reserved to this website.
        const rec = await ports.active().then((all) => all.find((r) => r.port === existing.port));
        if (rec && rec.websiteId === website.id) { port = existing.port; reused = true; }
      }
      if (!port) port = await ports.allocate({ purpose: 'deployment', websiteId: website.id, deploymentId: deployment.id, lease: { revisionId: rev.id } });
      await deployments.update(deployment.id, { port });
      await ops.advance(input.opId, { stage: 'deploying', progress: 55, message: `Allocated port ${port}${reused ? ' (reused existing assignment)' : ''}` });

      // Start the workload.
      const sessionSecret = newOpaqueToken(24);
      const dockerInfo = await docker.available();
      if (!dockerInfo.available) throw new AppError('DOCKER_UNAVAILABLE', `Cannot deploy without Docker: ${dockerInfo.detail ?? 'daemon not running'}`, 503);
      const imageTag = `wf-site-${website.slug}:r${rev.revisionNumber}`;
      await ops.advance(input.opId, { stage: 'building', progress: 62, message: `Building production container image ${imageTag}` });
      await docker.build({ contextDir: dir, tag: imageTag });
      await revisions.update(rev.id, { imageRef: imageTag, buildState: 'built' });

      // Revalidate the port right before starting the container.
      const portFree = await ports.revalidate(port);
      // (If something else bound it, allocate a fresh one.)
      if (!portFree) { await ports.release(port); port = await ports.allocate({ purpose: 'deployment', websiteId: website.id, deploymentId: deployment.id }); await deployments.update(deployment.id, { port }); }

      await ops.advance(input.opId, { stage: 'starting', progress: 72, message: `Starting isolated container on port ${port}` });
      containerRef = await docker.runContainer({
        name: containerName, image: imageTag, hostPort: port, containerPort: 3000,
        env: { DATABASE_URL: dbCreds.url(config.docker.dbHost, config.siteDbPort), SESSION_SECRET: sessionSecret, COOKIE_SECURE: 'false', SITE_URL: `http://localhost:${port}`, NODE_ENV: 'production' },
        labels: { 'webfactory.role': 'site', 'webfactory.website': website.id, 'webfactory.deployment': deployment.id, 'webfactory.revision': String(rev.revisionNumber) },
      });
      await deployments.update(deployment.id, { containerRef, containerName, imageRef: imageTag, status: 'starting', startedAt: new Date().toISOString() });

      // Health check — only mark healthy after it passes (FR-DP-07).
      await ops.advance(input.opId, { stage: 'health_check', progress: 85, message: 'Running health check' });
      const healthy = deps.healthPoll ? await deps.healthPoll(port, 90_000) : await waitForHealth(port, 90_000, containerName);
      if (!healthy) {
        const logs = await docker.logs(containerRef, 100).catch(() => '');
        await deployments.update(deployment.id, { status: 'failed', healthState: 'unhealthy', error: 'Health check failed', logsExcerpt: logs.slice(-2000), stoppedAt: new Date().toISOString() });
        throw new AppError('HEALTH_CHECK_FAILED', 'Deployment did not pass its health check', 500, logs ? { logs } : undefined);
      }
      // Success: activate the deployment (one active per website), move the port to this deployment.
      const oldPort = await switchActiveDeployment(website.id, deployment.id, port);
      await ports.markActive(port, deployment.id);
      if (oldPort) await ports.release(oldPort).catch(() => undefined);
      await revisions.update(rev.id, { buildState: 'validated' });
      await deployments.update(deployment.id, { status: 'healthy', healthState: 'healthy', error: null, logsExcerpt: (await docker.logs(containerRef, 40).catch(() => '')).slice(-1500) });
      await setStatus(website.id, 'healthy');
      await ops.advance(input.opId, { stage: 'starting', progress: 98, message: 'Deployment healthy' });
      const finalDeployment = (await deployments.findById(deployment.id))!;
      const result = { url: `http://localhost:${port}`, adminUrl: `http://localhost:${port}${rev ? (await blueprints.findByVersion(website.id, rev.blueprintVersion))?.blueprint.admin.path ?? '/admin' : '/admin'}`, deploymentId: deployment.id, port, revision: rev.revisionNumber };
      await ops.succeed(input.opId, result, `Deployed on port ${port}`);
      return { deployment: finalDeployment, url: result.url };
    } catch (e) {
      // Clean up the failed attempt; never touch the previously active deployment.
      if (containerRef) await docker.remove(containerName).catch(() => undefined);
      await deployments.update(deployment.id, { status: 'failed', error: redactString((e as Error).message).slice(0, 500), stoppedAt: new Date().toISOString() });
      // Release the port reserved for this failed attempt unless it belongs to the still-active deployment.
      if (port) {
        const active = await deployments.activeForWebsite(website.id);
        if (!active || active.port !== port) await ports.release(port).catch(() => undefined);
      }
      await setStatus(website.id, 'failed').catch(() => undefined);
      throw e;
    }
  }

  /** Make `deploymentId` the only active deployment; returns the previous deployment's port so the caller can release it once healthy. */
  async function switchActiveDeployment(websiteId: string, deploymentId: string, keepPort: number): Promise<number | null> {
    const previous = await deployments.activeForWebsite(websiteId);
    await deployments.activate(deploymentId, websiteId);
    if (previous && previous.id !== deploymentId && previous.port && previous.port !== keepPort) {
      if (previous.containerName) await docker.remove(previous.containerName).catch(() => undefined);
      return previous.port;
    }
    return null;
  }

  // ── lifecycle ops ─────────────────────────────────────────────────────────
  async function stopWebsite(websiteId: string, opId: string): Promise<void> {
    const dep = await deployments.activeForWebsite(websiteId);
    if (!dep) throw new AppError('NOT_FOUND', 'There is no active deployment to stop', 404);
    if (dep.containerName) {
      const info = await docker.inspect(dep.containerName);
      if (info) await docker.stop(dep.containerName);
    }
    await deployments.update(dep.id, { status: 'stopped', healthState: 'unknown', isActive: false, stoppedAt: new Date().toISOString() });
    // Keep the port reservation (shutdown state is certain only after container stop is confirmed; reservation is released on delete).
    await setStatus(websiteId, 'stopped');
    await ops.succeed(opId, { deploymentId: dep.id, stopped: true }, 'Deployment stopped');
  }

  async function startOrRestart(websiteId: string, opId: string, restart: boolean): Promise<void> {
    const dep = await deployments.activeForWebsite(websiteId);
    if (!dep?.containerName) throw new AppError('NOT_FOUND', 'There is no deployment to ' + (restart ? 'restart' : 'start'), 404);
    const info = await docker.inspect(dep.containerName);
    if (!info) throw new AppError('DEPLOYMENT_FAILED', `Container '${dep.containerName}' no longer exists`, 500);
    if (restart) await docker.restart(dep.containerName); else await docker.start(dep.containerName);
    const healthy = dep.port ? await waitForHealth(dep.port, 60_000, dep.containerName) : false;
    await deployments.update(dep.id, { status: healthy ? 'healthy' : 'unhealthy', healthState: healthy ? 'healthy' : 'unhealthy' });
    await setStatus(websiteId, healthy ? 'healthy' : 'failed');
    if (!healthy) throw new AppError('HEALTH_CHECK_FAILED', 'Deployment did not become healthy after ' + (restart ? 'restart' : 'start'), 500);
    await ops.succeed(opId, { deploymentId: dep.id, healthy: true }, restart ? 'Deployment restarted' : 'Deployment started');
  }

  async function rollback(websiteId: string, targetRevisionId: string | undefined, opId: string): Promise<void> {
    const website = await websites.findById(websiteId);
    if (!website) throw new AppError('NOT_FOUND', `Website '${websiteId}' was not found`, 404);
    const history = await deployments.listForWebsite(websiteId);
    // Find a previous healthy deployment (not the current active one) or an explicit revision's healthy deployment.
    const candidate = targetRevisionId
      ? history.find((d) => d.revisionId === targetRevisionId && d.healthState === 'healthy')
      : history.find((d) => d.isActive === false && d.healthState === 'healthy');
    if (!candidate) throw new AppError('NOT_FOUND', 'No previous healthy deployment is available to roll back to', 404);
    if (!candidate.containerName) throw new AppError('DEPLOYMENT_FAILED', 'The target deployment has no container to restore', 500);
    let info = await docker.inspect(candidate.containerName);
    if (!info) {
      // Container was replaced (same name) — rebuild and start the target revision image if present.
      throw new AppError('DEPLOYMENT_FAILED', `Container '${candidate.containerName}' for the previous deployment no longer exists; redeploy revision ${candidate.revisionId} instead`, 409);
    }
    if (!info.running) await docker.start(candidate.containerName);
    const port = candidate.port ?? info.port;
    const healthy = port ? await waitForHealth(port, 60_000, candidate.containerName) : false;
    if (!healthy) throw new AppError('HEALTH_CHECK_FAILED', 'Rolled-back deployment failed its health check', 500);
    if (port) await ports.markActive(port, candidate.id);
    const oldPort = await switchActiveDeployment(websiteId, candidate.id, port ?? 0);
    if (oldPort) await ports.release(oldPort).catch(() => undefined);
    await deployments.update(candidate.id, { status: 'healthy', healthState: 'healthy' });
    await setStatus(websiteId, 'healthy');
    await ops.succeed(opId, { deploymentId: candidate.id, port, rolledBackTo: candidate.revisionId }, `Rolled back to deployment ${candidate.id}`);
  }

  /**
   * Delete a website and all associated resources: container, route (tunnel + DNS), port
   * reservations, previews, database (when confirmed), and DB rows. Order matters: external
   * resources first, rows last.
   */
  async function destroyWebsite(websiteId: string, options: { dropDatabase: boolean }, opId: string): Promise<void> {
    const website = await websites.findById(websiteId);
    if (!website) throw new AppError('NOT_FOUND', `Website '${websiteId}' was not found`, 404);
    const deps = await deployments.listForWebsite(websiteId);
    const previewsList = await previews.listForWebsite(websiteId);
    const routes = await routesRepo(pool).listForWebsite(websiteId);

    // 1) Previews
    for (const p of previewsList) {
      if (p.status === 'ready' || p.status === 'building' || p.status === 'starting') await teardownPreview(p).catch(() => undefined);
    }
    // 2) Routes (tunnel + DNS)
    const { cloudflareService } = await import('./cloudflare.js');
    const cf = cloudflareService({ pool, config });
    for (const r of routes) {
      if (r.state === 'active' && config.cloudflare.enabled) await cf.unpublish(r.id).catch(() => undefined);
    }
    // 3) Containers + ports
    for (const d of deps) {
      if (d.containerName) await docker.remove(d.containerName).catch(() => undefined);
      if (d.port) await ports.release(d.port).catch(() => undefined);
    }
    // Any stray reservations for this website (e.g. from failed attempts)
    for (const r of await ports.active()) {
      if (r.websiteId === websiteId) await ports.release(r.port).catch(() => undefined);
    }
    // 4) Database (only when explicitly confirmed)
    if (options.dropDatabase) await sitedb.drop(websiteId, website.slug).catch(() => undefined);
    // 5) Rows (cascades children)
    await websites.delete(websiteId);
    await ops.succeed(opId, { websiteId, deleted: true, databaseDropped: options.dropDatabase }, 'Website deleted');
  }

  return {
    generate,
    buildAndStartPreview,
    stopPreview: (websiteId: string, opId?: string) => stopActivePreview(websiteId, opId),
    cleanupPreviews,
    deploy,
    stopWebsite,
    restartWebsite: (w: string, op: string) => startOrRestart(w, op, true),
    startWebsite: (w: string, op: string) => startOrRestart(w, op, false),
    rollback,
    destroyWebsite,
    waitForHealth,
    activePreview: (websiteId: string) => previews.findActiveForWebsite(websiteId),
    runBuild: (ctx: BuildContext) => (deps.buildRunner ? deps.buildRunner(ctx) : localBuild(ctx)),
  };
}
export type PipelineService = ReturnType<typeof pipelineService>;

