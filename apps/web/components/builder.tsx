'use client';

import * as React from 'react';
import { api, pollOperation, toView, type OperationView, type OperationRaw } from '@/lib/client';
import { Badge, Banner, CopyButton, Modal, ProgressBar, Spinner, StatusBadge, cx, fmtTime } from '@/components/ui';
import {
  CheckCircle2, Circle, Code2, ExternalLink, Globe, Layers, ListTree, Monitor, Play, Rocket, RefreshCw, ScrollText, Square, Smartphone, Tablet, Trash2, Undo2, FileJson, Eye, CircleAlert, Clock3,
} from 'lucide-react';

interface WebsiteStatus {
  website: { id: string; name: string; slug: string; type: string; status: string; description: string; templateId: string | null; templateVersion: string | null; createdAt: string; updatedAt: string };
  blueprintVersion: number | null;
  blueprintSummary: { pages: string[]; modules: string[]; design: { theme: string; colors: Record<string, string> } } | null;
  revision: { id: string; number: number; buildState: string; blueprintVersion: number } | null;
  deployment: { id: string; status: string; health: string; port: number | null; container: string | null; revisionId: string; startedAt: string | null } | null;
  deploymentHistory: Array<{ id: string; status: string; health: string; port: number | null; revisionId: string; createdAt: string }>;
  routes: Array<{ id: string; hostname: string; state: string; port: number; url: string | null }>;
  publicUrl: string | null;
  localUrl: string | null;
  preview: { id: string; status: string; revisionId: string | null; expiresAt: string; port: number | null } | null;
  database: { dbName: string; lifecycleState: string; schemaVersion: string } | null;
  recentOperations: Array<{ id: string; kind: string; status: string; stage: string; createdAt: string }>;
}

interface BlueprintData {
  blueprint: {
    project: { name: string; slug: string; type: string; tagline: string; description: string };
    design: { theme: string; colorScheme: string; colors: Record<string, string>; typography: { headingFont: string; bodyFont: string; googleFonts: string[] }; layout: { maxWidth: string; radius: string } };
    modules: Array<{ name: string; version: string }>;
    database: { packages: string[] };
    auth: { enabled: boolean; roles: string[]; selfRegistration: boolean };
    admin: { enabled: boolean; path: string; title: string };
    domain: { hostname: string | null; requireApproval: boolean };
    pages: Array<{ path: string; title: string; sections: Array<{ id: string; component: string }> }>;
    components: Array<{ name: string }>;
  };
  version: number;
  versions: Array<{ version: number; createdAt: string; note: string }>;
}

const STEPS: Array<{ key: string; label: string }> = [
  { key: 'blueprint_created', label: 'Blueprint validated' },
  { key: 'components_resolved', label: 'Components resolved' },
  { key: 'modules_resolved', label: 'Modules resolved' },
  { key: 'database_resolved', label: 'Database resolved' },
  { key: 'frontend_generated', label: 'Frontend generated' },
  { key: 'backend_generated', label: 'Backend generated' },
  { key: 'migrations_generated', label: 'Migrations generated' },
  { key: 'admin_generated', label: 'Admin generated' },
  { key: 'building', label: 'Building' },
  { key: 'starting_preview', label: 'Starting preview' },
  { key: 'health_check', label: 'Health check' },
  { key: 'preview_ready', label: 'Preview ready' },
];

const STAGE_LABELS: Record<string, string> = {
  queued: 'Queued', blueprint_created: 'Blueprint validated', components_resolved: 'Components resolved', modules_resolved: 'Modules resolved', database_resolved: 'Database resolved',
  frontend_generated: 'Frontend generated', backend_generated: 'Backend generated', migrations_generated: 'Migrations generated', admin_generated: 'Admin generated',
  building: 'Building', starting_preview: 'Starting preview', health_check: 'Health check', preview_ready: 'Preview ready', deploying: 'Deploying', starting: 'Starting', publishing: 'Publishing', published: 'Published', unpublishing: 'Unpublishing', done: 'Done', failed: 'Failed',
};
const stageIndex = (stage: string) => STEPS.findIndex((s) => s.key === stage);

type TabKey = 'preview' | 'blueprint' | 'deploy' | 'logs';

export function Builder({ id }: { id: string }) {
  const [status, setStatus] = React.useState<WebsiteStatus | null>(null);
  const [blueprint, setBlueprint] = React.useState<BlueprintData | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState<TabKey>('preview');
  const [viewport, setViewport] = React.useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [op, setOp] = React.useState<OperationView | null>(null);
  const [events, setEvents] = React.useState<Array<{ stage: string; status: string; progress: number; message: string; created_at: string }>>([]);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const [previewFrameKey, setPreviewFrameKey] = React.useState(0);
  const [logs, setLogs] = React.useState<{ build?: { logs: string; state: string | null; error: string | null; revision: number | null }; runtime?: { logs: string; status: string | null; health: string | null; error: string | null } } | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [modal, setModal] = React.useState<'publish' | 'delete' | 'api' | null>(null);
  const [hostname, setHostname] = React.useState('');
  const [approvalRef, setApprovalRef] = React.useState('');
  const [confirmSlug, setConfirmSlug] = React.useState('');
  const [dropDb, setDropDb] = React.useState(false);
  const [publishInfo, setPublishInfo] = React.useState<{ message?: string; approvalRequired?: boolean; operationId?: string } | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);

  const loadStatus = React.useCallback(async () => {
    const r = await api<WebsiteStatus & { error?: { message?: string } }>(`/api/websites/${id}`);
    if (!r.ok) { setError(r.data?.error?.message ?? 'Could not load the website'); return; }
    setError(null);
    setStatus(r.data);
    if (r.data.routes?.[0]?.hostname) setHostname((h) => h || r.data.routes[0]!.hostname);
    if (r.data.preview?.status === 'ready') {
      const p = await api<{ preview: { url: string | null } | null }>(`/api/websites/${id}/preview`);
      if (p.ok && p.data.preview?.url) setPreviewUrl(p.data.preview.url);
    } else {
      setPreviewUrl(null);
    }
  }, [id]);

  const loadBlueprint = React.useCallback(async () => {
    const r = await api<BlueprintData>(`/api/websites/${id}/blueprint`);
    if (r.ok) setBlueprint(r.data);
  }, [id]);

  React.useEffect(() => { void loadStatus(); void loadBlueprint(); }, [loadStatus, loadBlueprint]);

  // While an operation runs, poll it and refresh the website status when it finishes.
  const follow = React.useCallback(async (operationId: string, kind: string) => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setEvents([]); setBusy(kind);
    const r = await api<{ operation: OperationRaw; events: Array<{ stage: string; status: string; progress: number; message: string; created_at: string }> }>(`/api/operations/${operationId}`);
    if (r.ok) { setOp(toView(r.data.operation)); setEvents(r.data.events ?? []); }
    const final = await pollOperation(operationId, async (view) => {
      setOp(view);
      const ev = await api<{ events: Array<{ stage: string; status: string; progress: number; message: string; created_at: string }> }>(`/api/operations/${operationId}`);
      if (ev.ok) setEvents(ev.data.events ?? []);
    }, { signal: ac.signal, intervalMs: 1200 });
    setBusy(null);
    if (final) { setOp(final); }
    await loadStatus();
    if (kind === 'website.preview.start' || kind === 'website.generate') await loadBlueprint();
  }, [loadStatus, loadBlueprint]);

  async function startAction(kind: 'generate' | 'preview' | 'deploy' | 'stop' | 'restart' | 'rollback') {
    setError(null);
    await loadStatus();
    let path = `/api/websites/${id}/${kind}`;
    let body: unknown = undefined;
    if (kind === 'stop') body = {};
    if (kind === 'preview' || kind === 'deploy' || kind === 'restart' || kind === 'rollback' || kind === 'generate') body = {};
    if (kind === 'stop') {
      setBusy('website.stop');
      const r = await api<{ operation_id?: string; error?: { message?: string } }>(path, { method: 'POST', json: body });
      setBusy(null);
      if (!r.ok) { setError(r.data?.error?.message ?? 'Stop failed'); return; }
      await loadStatus(); return;
    }
    const r = await api<{ operation_id?: string; error?: { message?: string } }>(path, { method: 'POST', json: body });
    if (!r.ok || !r.data.operation_id) { setError(r.data?.error?.message ?? `Could not start ${kind}`); return; }
    await follow(r.data.operation_id, `website.${kind}`);
  }

  async function submitPublish() {
    if (!hostname.trim()) return;
    setBusy('publish');
    const r = await api<{ status?: string; operation_id?: string; routeId?: string; hostname?: string; error?: { message?: string }; message?: string; approval_required?: boolean }>(`/api/websites/${id}/publish`, { method: 'POST', json: { hostname: hostname.trim(), approvalRef: approvalRef.trim() || undefined } });
    setBusy(null);
    if (!r.ok) { setModal('publish'); setError(r.data?.error?.message ?? 'Publish request failed'); return; }
    setModal(null);
    setPublishInfo({ message: r.data.message ?? r.data.status, approvalRequired: r.data.approval_required, operationId: r.data.operation_id });
    if (r.data.operation_id) await follow(r.data.operation_id, 'website.publish');
  }

  async function approveRoute(routeId: string) {
    const ref = (approvalRef.trim() || `${new Date().toISOString()} — dashboard operator`);
    setBusy('approve');
    const r = await api<{ operation_id?: string; error?: { message?: string } }>(`/api/routes/${routeId}/approve`, { method: 'POST', json: { approvalRef: ref } });
    setBusy(null);
    if (!r.ok || !r.data.operation_id) { setError(r.data?.error?.message ?? 'Approval failed'); return; }
    setModal(null);
    await follow(r.data.operation_id, 'route.approve');
  }

  async function unpublishRoute(routeId: string) {
    setBusy('unpublish');
    const r = await api<{ operation_id?: string }>(`/api/routes/${routeId}/unpublish`, { method: 'POST', json: {} });
    setBusy(null);
    if (r.ok && r.data.operation_id) await follow(r.data.operation_id, 'website.unpublish');
  }

  async function loadLogs(type: 'build' | 'runtime') {
    const r = await api<{ build?: never; runtime?: never } & typeof logs>(`/api/websites/${id}/logs?type=${type}`);
    if (r.ok) setLogs(r.data ?? null);
  }

  async function doDelete() {
    setModal(null);
    const r = await api<{ ok?: boolean; error?: { message?: string } }>(`/api/websites/${id}?confirmation=${encodeURIComponent(confirmSlug)}${dropDb ? '&dropDatabase=true' : ''}`, { method: 'DELETE' });
    if (!r.ok) { setError(r.data?.error?.message ?? 'Delete failed'); return; }
    window.location.href = '/websites';
  }

  if (error && !status) return <Banner tone="err" title="Website unavailable">{error}</Banner>;
  if (!status) return <div className="flex items-center gap-2 py-16 text-sm text-[var(--ink-3)]"><Spinner /> Loading website…</div>;

  const w = status.website;
  const db = status.deployment;
  const pendingRoute = status.routes.find((r) => r.state === 'pending_approval');
  const activeRoute = status.routes.find((r) => r.state === 'active');
  const running = op && ['queued', 'running'].includes(op.state);
  const pipelineOp = running || (op && op.kind.match(/preview|generate|deploy|build/)) ? op : null;

  const tabCls = (k: TabKey) => cx('tab', tab === k && '!border !border-[var(--line)]');
  const vpWidth = viewport === 'desktop' ? '100%' : viewport === 'tablet' ? '768px' : '390px';

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold tracking-[-0.02em]">{w.name}</h1>
            <StatusBadge status={w.status} />
            <Badge tone="neutral" dot={false}>{w.type}</Badge>
            {status.blueprintVersion ? <Badge tone="neutral" dot={false}>blueprint v{status.blueprintVersion}</Badge> : null}
            {status.revision ? <Badge tone="neutral" dot={false}>revision {status.revision.number}</Badge> : null}
          </div>
          <p className="mt-1 text-[13px] text-[var(--ink-3)]">
            <span className="mono">{w.slug}</span>
            {db?.port ? <span> · port <span className="mono">{db.port}</span></span> : null}
            {status.database ? <span> · db <span className="mono">{status.database.dbName}</span></span> : null}
            {w.templateId ? <span> · template <span className="mono">{w.templateId}@{w.templateVersion}</span></span> : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void startAction('generate')} disabled={!!busy}><Code2 className="h-3.5 w-3.5" /> Generate</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void startAction('preview')} disabled={!!busy}><Play className="h-3.5 w-3.5" /> Preview</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void startAction('deploy')} disabled={!!busy}><Rocket className="h-3.5 w-3.5" /> Deploy</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setModal('publish')} disabled={!!busy || !db || db.health !== 'healthy'} title={!db || db.health !== 'healthy' ? 'Deploy a healthy revision before publishing' : 'Publish via Cloudflare Tunnel'}><Globe className="h-3.5 w-3.5" /> Publish</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void loadStatus()} aria-label="Refresh status" title="Refresh"><RefreshCw className="h-3.5 w-3.5" /></button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setModal('api')} title="MCP / API identifiers"><FileJson className="h-3.5 w-3.5" /></button>
        </div>
      </div>

      {error ? <Banner tone="err">{error}</Banner> : null}

      {/* Live operation pipeline */}
      {pipelineOp ? (
        <section className="card overflow-hidden" aria-live="polite">
          <div className="flex flex-wrap items-center gap-3 border-b border-[var(--line)] px-4 py-3">
            <StatusBadge status={pipelineOp.state} label={pipelineOp.state === 'running' ? `${STAGE_LABELS[pipelineOp.stage] ?? pipelineOp.stage}…` : pipelineOp.state.replace(/_/g, ' ')} />
            <span className="text-[13px] font-medium">{pipelineOp.kind.replace(/\./g, ' ')}</span>
            <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--ink-3)]">{pipelineOp.message}</span>
            <span className="text-[12.5px] font-medium tabular">{pipelineOp.progress}%</span>
          </div>
          <div className="px-4 pt-3"><ProgressBar value={pipelineOp.progress} state={pipelineOp.state} /></div>
          {pipelineOp.kind !== 'website.publish' && pipelineOp.kind !== 'website.unpublish' ? (
            <ol className="grid grid-cols-2 gap-x-4 gap-y-1.5 px-4 pb-4 pt-3 sm:grid-cols-3 lg:grid-cols-4">
              {STEPS.map((s, i) => {
                const reached = stageIndex(pipelineOp.stage) >= i || pipelineOp.state === 'succeeded';
                const isCurrent = pipelineOp.stage === s.key && ['running', 'failed'].includes(pipelineOp.state);
                return (
                  <li key={s.key} className={cx('flex items-center gap-2 text-[12.5px]', reached ? 'text-[var(--ink)]' : 'text-[var(--ink-3)]')}>
                    {pipelineOp.state === 'failed' && isCurrent ? <CircleAlert className="h-3.5 w-3.5 shrink-0 text-[var(--err)]" aria-hidden="true" /> : reached ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--ok)]" aria-hidden="true" /> : isCurrent ? <Spinner className="h-3.5 w-3.5 shrink-0" /> : <Circle className="h-3.5 w-3.5 shrink-0 opacity-50" aria-hidden="true" />}
                    <span className={cx(isCurrent && 'font-medium')}>{s.label}</span>
                  </li>
                );
              })}
            </ol>
          ) : null}
          {pipelineOp.error ? (
            <div className="border-t border-[var(--line)] px-4 py-3"><Banner tone="err" title={pipelineOp.error.code.replace(/_/g, ' ')}>{pipelineOp.error.message}</Banner></div>
          ) : null}
          {events.length > 0 ? (
            <ul className="max-h-40 overflow-y-auto border-t border-[var(--line)] px-4 py-2 text-[12px] scroll-thin">
              {events.slice(-8).map((e, i) => (
                <li key={i} className="flex gap-2 py-0.5"><span className="w-14 shrink-0 text-[var(--ink-3)] tabular">{new Date(e.created_at).toLocaleTimeString()}</span><span className="text-[var(--ink-2)]">{e.message || e.stage.replace(/_/g, ' ')}</span></li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {op && !running && (op.state === 'succeeded' || op.state === 'failed') && !pipelineOp ? (
        <Banner tone={op.state === 'succeeded' ? 'ok' : 'err'} title={op.state === 'succeeded' ? `${op.kind.replace(/\./g, ' ')} completed` : `${op.kind.replace(/\./g, ' ')} failed`} action={<button type="button" className="btn btn-ghost btn-sm" onClick={() => setOp(null)}>Dismiss</button>}>
          {op.error ? op.error.message : op.message}
        </Banner>
      ) : null}

      {/* Pending publish approval */}
      {pendingRoute && !running ? (
        <Banner tone="warn" title={`Publishing ${pendingRoute.hostname} needs approval`} action={<button type="button" className="btn btn-accent btn-sm" disabled={!!busy} onClick={() => void approveRoute(pendingRoute.id)}>Approve & publish</button>}>
          The route is ready to be configured on the Cloudflare Tunnel (localhost:{pendingRoute.port}). Nothing is public until you approve.
        </Banner>
      ) : null}
      {publishInfo?.approvalRequired && !pendingRoute && !running ? (
        <Banner tone="info" title="Publish requested">{publishInfo.message}</Banner>
      ) : null}

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b border-[var(--line)]" role="tablist" aria-label="Workspace sections">
        {([
          ['preview', 'Preview', Monitor],
          ['blueprint', 'Blueprint', ListTree],
          ['deploy', 'Deployment', Rocket],
          ['logs', 'Logs', ScrollText],
        ] as Array<[TabKey, string, React.ComponentType<{ className?: string }>]>).map(([key, label, Icon]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} data-active={tab === key} className={tabCls(key)} onClick={() => { setTab(key); if (key === 'logs') void loadLogs('build'); }}>
            <span className="inline-flex items-center gap-1.5"><Icon className="h-3.5 w-3.5" aria-hidden="true" />{label}</span>
          </button>
        ))}
      </div>

      {/* ── Preview tab ── */}
      {tab === 'preview' ? (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="inline-flex rounded-lg bg-[#ecebe6] p-1" role="group" aria-label="Preview viewport">
                {([['desktop', 'Desktop', Monitor], ['tablet', 'Tablet', Tablet], ['mobile', 'Mobile', Smartphone]] as Array<['desktop' | 'tablet' | 'mobile', string, React.ComponentType<{ className?: string }>]>).map(([key, label, Icon]) => (
                  <button key={key} type="button" data-active={viewport === key} className="tab" aria-pressed={viewport === key} onClick={() => setViewport(key)} title={label}><Icon className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />{label}</button>
                ))}
              </div>
              {previewUrl ? (
                <>
                  <Badge tone="warn" dot>Private preview</Badge>
                  <span className="hidden text-[12px] text-[var(--ink-3)] md:inline">Revision {status.preview?.revisionId ? status.revision?.number ?? '—' : '—'} · expires {fmtTime(status.preview?.expiresAt)}</span>
                </>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              {previewUrl ? (
                <>
                  <CopyButton text={typeof window !== 'undefined' ? `${window.location.origin}${previewUrl}` : previewUrl} label="Copy preview link" />
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPreviewFrameKey((k) => k + 1)}><RefreshCw className="h-3.5 w-3.5" /> Reload</button>
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => void startAction('stop')} disabled={!!busy}><Square className="h-3.5 w-3.5" /> Stop preview</button>
                </>
              ) : (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => void startAction('preview')} disabled={!!busy}><Play className="h-3.5 w-3.5" /> Start live preview</button>
              )}
            </div>
          </div>

          {previewUrl ? (
            <div className="flex justify-center rounded-xl border border-[var(--line)] bg-[#e9e8e2] p-3 sm:p-5">
              <div className="overflow-hidden rounded-lg border border-[var(--line-strong)] bg-white shadow-md transition-[width] duration-200" style={{ width: vpWidth, maxWidth: '100%' }}>
                <div className="flex h-8 items-center gap-1.5 border-b border-[var(--line)] bg-[var(--surface-2)] px-3" aria-hidden="true">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#e0b4ac]" /><span className="h-2.5 w-2.5 rounded-full bg-[#e6d3a3]" /><span className="h-2.5 w-2.5 rounded-full bg-[#b9d6bc]" />
                  <span className="ml-2 truncate text-[11px] text-[var(--ink-3)]">Private preview · not public</span>
                </div>
                <iframe key={previewFrameKey} title="Website preview" src={previewUrl} className="h-[70vh] min-h-[480px] w-full bg-white" sandbox="allow-same-origin allow-scripts allow-forms allow-popups" />
              </div>
            </div>
          ) : (
            <div className="card flex flex-col items-center justify-center px-6 py-16 text-center">
              <Eye className="h-7 w-7 text-[var(--ink-3)]" aria-hidden="true" />
              <p className="mt-3 text-[14px] font-medium">No live preview yet</p>
              <p className="mt-1 max-w-md text-[13px] text-[var(--ink-3)]">
                {status.preview && status.preview.status !== 'ready'
                  ? `Preview is ${status.preview.status.replace(/_/g, ' ')}. The pipeline above shows real progress.`
                  : 'Start a preview to generate, build and run the latest revision behind a private, expiring URL. The real pipeline stages appear above as they run.'}
              </p>
              <button type="button" className="btn btn-primary mt-5" onClick={() => void startAction('preview')} disabled={!!busy}><Play className="h-4 w-4" /> Start live preview</button>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="card px-4 py-3">
              <p className="text-[11.5px] font-medium uppercase tracking-[0.06em] text-[var(--ink-3)]">Local service</p>
              {db?.port ? <p className="mt-1 mono text-[13px]">http://localhost:{db.port}</p> : <p className="mt-1 text-[13px] text-[var(--ink-3)]">Not deployed yet</p>}
              <div className="mt-2 flex items-center gap-2">{db ? <StatusBadge status={db.status} /> : null}{db ? <Badge tone={db.health === 'healthy' ? 'ok' : 'warn'}>health: {db.health}</Badge> : null}</div>
            </div>
            <div className="card px-4 py-3">
              <p className="text-[11.5px] font-medium uppercase tracking-[0.06em] text-[var(--ink-3)]">Public route</p>
              {activeRoute ? <a className="mt-1 inline-flex items-center gap-1 text-[13px] font-medium underline-offset-4 hover:underline" href={`https://${activeRoute.hostname}`} target="_blank" rel="noreferrer">{activeRoute.hostname} <ExternalLink className="h-3.5 w-3.5" /></a> : <p className="mt-1 text-[13px] text-[var(--ink-3)]">{pendingRoute ? `${pendingRoute.hostname} · awaiting approval` : 'Not published'}</p>}
              {activeRoute ? <Badge tone="ok" className="mt-2">Public</Badge> : <Badge tone="warn" className="mt-2">Private</Badge>}
            </div>
            <div className="card px-4 py-3">
              <p className="text-[11.5px] font-medium uppercase tracking-[0.06em] text-[var(--ink-3)]">Revision & build</p>
              {status.revision ? <p className="mt-1 text-[13px]">Revision {status.revision.number} · <StatusBadge status={status.revision.buildState} /></p> : <p className="mt-1 text-[13px] text-[var(--ink-3)]">Not generated yet</p>}
              {status.database ? <p className="mt-2 text-[12px] text-[var(--ink-3)]">DB: <span className="mono">{status.database.dbName}</span> · {status.database.schemaVersion} migration(s)</p> : null}
            </div>
          </div>
        </section>
      ) : null}

      {/* ── Blueprint tab ── */}
      {tab === 'blueprint' ? (
        blueprint ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="card overflow-hidden lg:col-span-2">
              <header className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
                <h2 className="text-[14px] font-semibold">Blueprint v{blueprint.version}</h2>
                <Badge tone="neutral" dot={false}>{blueprint.versions.length} version{blueprint.versions.length === 1 ? '' : 's'}</Badge>
              </header>
              <dl className="divide-y divide-[var(--line)] text-[13px]">
                <Row k="Pages">{blueprint.blueprint.pages.map((p) => <span key={p.path} className="mr-2 inline-flex items-center gap-1 rounded bg-[#efeee9] px-1.5 py-0.5 text-[12px]"><span className="mono">{p.path}</span><span className="text-[var(--ink-3)]">· {p.sections.length} sections</span></span>)}{blueprint.blueprint.pages.length === 0 ? '—' : null}</Row>
                <Row k="Modules">{blueprint.blueprint.modules.length ? blueprint.blueprint.modules.map((m) => <Badge key={m.name} tone="neutral" dot={false} className="mr-1.5 mb-1"><span className="mono">{m.name}@{m.version}</span></Badge>) : <span className="text-[var(--ink-3)]">None</span>}</Row>
                <Row k="Schema packages">{blueprint.blueprint.database.packages.length ? blueprint.blueprint.database.packages.map((s) => <Badge key={s} tone="neutral" dot={false} className="mr-1.5 mb-1"><span className="mono">{s}</span></Badge>) : <span className="text-[var(--ink-3)]">None</span>}</Row>
                <Row k="Design">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {Object.entries(blueprint.blueprint.design.colors).filter(([k]) => ['primary', 'background', 'foreground', 'accent', 'muted'].includes(k)).map(([k, v]) => (
                      <span key={k} className="inline-flex items-center gap-1.5 rounded border border-[var(--line)] px-1.5 py-0.5 text-[11.5px]"><span className="h-3 w-3 rounded-sm border border-black/10" style={{ background: v }} aria-hidden="true" /><span className="mono">{v}</span><span className="text-[var(--ink-3)]">{k}</span></span>
                    ))}
                    <span className="ml-1 text-[12px] text-[var(--ink-3)]">{blueprint.blueprint.design.typography.headingFont.split(',')[0]} / {blueprint.blueprint.design.typography.bodyFont.split(',')[0]}</span>
                  </div>
                </Row>
                <Row k="Auth">{blueprint.blueprint.auth.enabled ? <span>Enabled · roles: {blueprint.blueprint.auth.roles.join(', ')}</span> : <span className="text-[var(--ink-3)]">Disabled</span>}</Row>
                <Row k="Admin dashboard">{blueprint.blueprint.admin.enabled ? <span>Enabled at <span className="mono">{blueprint.blueprint.admin.path}</span> · {blueprint.blueprint.admin.title}</span> : <span className="text-[var(--ink-3)]">Disabled</span>}</Row>
                <Row k="Domain">{blueprint.blueprint.domain.hostname ? <span className="mono">{blueprint.blueprint.domain.hostname}</span> : <span className="text-[var(--ink-3)]">No hostname set</span>}{blueprint.blueprint.domain.requireApproval ? <span className="ml-2 text-[12px] text-[var(--ink-3)]">· approval required to publish</span> : null}</Row>
              </dl>
            </div>
            <div className="flex flex-col gap-4">
              <div className="card overflow-hidden">
                <header className="border-b border-[var(--line)] px-4 py-3"><h2 className="text-[14px] font-semibold">Sections by page</h2></header>
                <div className="max-h-[420px] overflow-y-auto p-4 scroll-thin">
                  {blueprint.blueprint.pages.map((p) => (
                    <div key={p.path} className="mb-4 last:mb-0">
                      <p className="mono text-[12px] font-medium">{p.path} <span className="font-sans text-[var(--ink-3)]">· {p.title}</span></p>
                      <ol className="mt-1.5 flex flex-col gap-1">
                        {p.sections.map((s, i) => (
                          <li key={s.id} className="flex items-center gap-2 rounded-md bg-[var(--surface-2)] px-2 py-1.5 text-[12.5px]"><span className="w-4 text-right text-[var(--ink-3)] tabular">{i + 1}</span><span className="font-medium">{s.component}</span><span className="ml-auto mono text-[11px] text-[var(--ink-3)]">#{s.id}</span></li>
                        ))}
                        {p.sections.length === 0 ? <li className="text-[12px] text-[var(--ink-3)]">No sections</li> : null}
                      </ol>
                    </div>
                  ))}
                </div>
              </div>
              <div className="card overflow-hidden">
                <header className="border-b border-[var(--line)] px-4 py-3"><h2 className="text-[14px] font-semibold">Version history</h2></header>
                <ul className="divide-y divide-[var(--line)]">
                  {blueprint.versions.map((v) => (
                    <li key={v.version} className="flex items-center justify-between px-4 py-2 text-[12.5px]"><span className="font-medium">v{v.version}</span><span className="truncate px-2 text-[var(--ink-3)]">{v.note || '—'}</span><span className="shrink-0 text-[11.5px] text-[var(--ink-3)]">{fmtTime(v.createdAt)}</span></li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        ) : <div className="flex items-center gap-2 py-10 text-sm text-[var(--ink-3)]"><Spinner /> Loading blueprint…</div>
      ) : null}

      {/* ── Deployment tab ── */}
      {tab === 'deploy' ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="card lg:col-span-2">
            <header className="border-b border-[var(--line)] px-4 py-3"><h2 className="text-[14px] font-semibold">Runtime</h2></header>
            <div className="p-4">
              {db ? (
                <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-[13px] sm:grid-cols-2">
                  <KV k="Status"><StatusBadge status={db.status} /></KV>
                  <KV k="Health"><StatusBadge status={db.health} /></KV>
                  <KV k="Port"><span className="mono">{db.port ?? '—'}</span></KV>
                  <KV k="Container"><span className="mono text-[12px]">{db.container ?? '—'}</span></KV>
                  <KV k="Revision"><span className="mono text-[12px]">{db.revisionId}</span></KV>
                  <KV k="Started">{fmtTime(db.startedAt)}</KV>
                  <KV k="Local URL">{db.port ? <a className="underline-offset-4 hover:underline" href={`http://localhost:${db.port}`} target="_blank" rel="noreferrer">http://localhost:{db.port}</a> : '—'}</KV>
                  <KV k="Public URL">{activeRoute ? <a className="underline-offset-4 hover:underline" href={`https://${activeRoute.hostname}`} target="_blank" rel="noreferrer">https://{activeRoute.hostname}</a> : '—'}</KV>
                </dl>
              ) : (
                <p className="text-[13px] text-[var(--ink-3)]">Not deployed yet. Deploy builds a hardened container image and runs it on an auto-allocated port between {3000} and {4000}, then waits for the health check.</p>
              )}
              {db ? (
                <div className="mt-5 flex flex-wrap gap-2 border-t border-[var(--line)] pt-4">
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void startAction('restart')} disabled={!!busy}><RefreshCw className="h-3.5 w-3.5" /> Restart</button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void startAction('stop')} disabled={!!busy}><Square className="h-3.5 w-3.5" /> Stop</button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void startAction('rollback')} disabled={!!busy || status.deploymentHistory.filter((d) => d.health === 'healthy' && d.id !== db.id).length === 0} title="Restore the previous healthy deployment"><Undo2 className="h-3.5 w-3.5" /> Roll back</button>
                  <button type="button" className="btn btn-danger btn-sm ml-auto" onClick={() => setModal('delete')}><Trash2 className="h-3.5 w-3.5" /> Delete website…</button>
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-4">
            <div className="card">
              <header className="border-b border-[var(--line)] px-4 py-3"><h2 className="text-[14px] font-semibold">Public routes</h2></header>
              {status.routes.length === 0 ? <p className="px-4 py-5 text-[13px] text-[var(--ink-3)]">No routes. Publishing a healthy deployment creates one through the existing Cloudflare Tunnel.</p> : (
                <ul className="divide-y divide-[var(--line)]">
                  {status.routes.map((r) => (
                    <li key={r.id} className="flex flex-col gap-1.5 px-4 py-3">
                      <div className="flex items-center justify-between gap-2"><span className="mono truncate text-[12.5px] font-medium">{r.hostname}</span><StatusBadge status={r.state} /></div>
                      <p className="text-[12px] text-[var(--ink-3)]">→ localhost:{r.port}</p>
                      <div className="flex gap-2">
                        {r.state === 'pending_approval' ? <button type="button" className="btn btn-accent btn-sm" onClick={() => void approveRoute(r.id)} disabled={!!busy}>Approve & publish</button> : null}
                        {r.state === 'active' ? <button type="button" className="btn btn-secondary btn-sm" onClick={() => void unpublishRoute(r.id)} disabled={!!busy}>Unpublish</button> : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="card">
              <header className="border-b border-[var(--line)] px-4 py-3"><h2 className="text-[14px] font-semibold">Deployment history</h2></header>
              {status.deploymentHistory.length === 0 ? <p className="px-4 py-5 text-[13px] text-[var(--ink-3)]">No deployments yet.</p> : (
                <ul className="divide-y divide-[var(--line)] text-[12.5px]">
                  {status.deploymentHistory.map((d) => (
                    <li key={d.id} className="flex items-center gap-2 px-4 py-2.5">
                      <StatusBadge status={d.status} />
                      <span className="mono text-[12px]">{d.port ?? '—'}</span>
                      <span className="ml-auto text-[11.5px] text-[var(--ink-3)]">{fmtTime(d.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* ── Logs tab ── */}
      {tab === 'logs' ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadLogs('build')}>Build logs</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadLogs('runtime')}>Runtime logs</button>
          </div>
          {logs?.build ? (
            <div className="card overflow-hidden">
              <header className="flex items-center justify-between border-b border-[var(--line)] px-4 py-2.5"><h2 className="text-[13px] font-semibold">Build · revision {logs.build.revision ?? '—'} · {logs.build.state ?? '—'}</h2></header>
              {logs.build.error ? <div className="px-4 pt-3"><Banner tone="err">{logs.build.error}</Banner></div> : null}
              <pre className="scroll-thin max-h-[460px] overflow-auto whitespace-pre-wrap break-words bg-[#1a1a18] p-4 text-[12px] leading-relaxed text-[#e8e6df]">{logs.build.logs || 'No build logs yet — run Generate or Preview.'}</pre>
            </div>
          ) : null}
          {logs?.runtime ? (
            <div className="card overflow-hidden">
              <header className="flex items-center justify-between border-b border-[var(--line)] px-4 py-2.5"><h2 className="text-[13px] font-semibold">Runtime · {logs.runtime.status ?? '—'} · health {logs.runtime.health ?? '—'}</h2></header>
              {logs.runtime.error ? <div className="px-4 pt-3"><Banner tone="err">{logs.runtime.error}</Banner></div> : null}
              <pre className="scroll-thin max-h-[460px] overflow-auto whitespace-pre-wrap break-words bg-[#1a1a18] p-4 text-[12px] leading-relaxed text-[#e8e6df]">{logs.runtime.logs || 'No runtime logs yet — deploy the website first.'}</pre>
            </div>
          ) : null}
          {!logs ? <div className="py-10 text-center text-[13px] text-[var(--ink-3)]">Choose build or runtime logs.</div> : null}
        </div>
      ) : null}

      {/* Publish modal */}
      <Modal open={modal === 'publish'} onClose={() => setModal(null)} title="Publish website">
        <div className="flex flex-col gap-4">
          <p className="text-[13px] text-[var(--ink-2)]">Publishing maps a public hostname to this website's healthy deployment through the existing Cloudflare Tunnel. By default it requires an explicit approval step.</p>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="pub-host" className="text-[12px] font-medium text-[var(--ink-2)]">Hostname</label>
            <input id="pub-host" className="field mono" placeholder="atlas-restaurant.my-domain.com" value={hostname} onChange={(e) => setHostname(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="pub-ref" className="text-[12px] font-medium text-[var(--ink-2)]">Approval reference <span className="font-normal text-[var(--ink-3)]">(optional now; can be given at approval)</span></label>
            <input id="pub-ref" className="field" placeholder="e.g. ticket-123 / approved by owner" value={approvalRef} onChange={(e) => setApprovalRef(e.target.value)} />
          </div>
          {db ? <p className="text-[12px] text-[var(--ink-3)]">Target: localhost:{db.port} · deployment <span className="mono">{db.id}</span></p> : null}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-secondary" onClick={() => setModal(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={!hostname.trim() || !!busy} onClick={() => void submitPublish()}>Request publish</button>
          </div>
        </div>
      </Modal>

      {/* Delete modal */}
      <Modal open={modal === 'delete'} onClose={() => setModal(null)} title="Delete website">
        <div className="flex flex-col gap-4">
          <Banner tone="err" title="This cannot be undone">The container, routes, port reservation and database records for this website are removed.</Banner>
          <p className="text-[13px] text-[var(--ink-2)]">Type the website slug <span className="mono font-medium">{w.slug}</span> to confirm.</p>
          <input aria-label="Confirm slug" className="field mono" value={confirmSlug} onChange={(e) => setConfirmSlug(e.target.value)} placeholder={w.slug} />
          <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="mt-0.5" checked={dropDb} onChange={(e) => setDropDb(e.target.checked)} /><span>Also drop the website's own PostgreSQL database and role (<span className="mono">{status.database?.dbName ?? '—'}</span>).</span></label>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-secondary" onClick={() => setModal(null)}>Cancel</button>
            <button type="button" className="btn btn-danger" disabled={confirmSlug !== w.slug} onClick={() => void doDelete()}>Delete permanently</button>
          </div>
        </div>
      </Modal>

      {/* API / MCP identifiers modal */}
      <Modal open={modal === 'api'} onClose={() => setModal(null)} title="MCP & API identifiers">
        <div className="flex flex-col gap-3 text-[13px]">
          <p className="text-[var(--ink-2)]">Atlas can manage this website through MCP tools using these ids:</p>
          <pre className="scroll-thin overflow-auto rounded-md bg-[#1a1a18] p-3 text-[12px] leading-relaxed text-[#e8e6df]">{JSON.stringify({
            website_id: w.id,
            slug: w.slug,
            blueprint_version: status.blueprintVersion,
            revision_id: status.revision?.id ?? null,
            deployment_id: db?.id ?? null,
            tools: ['website_get', 'website_status', 'website_blueprint_get', 'website_generate', 'website_preview_start', 'website_deploy', 'website_publish'],
          }, null, 2)}</pre>
          <div className="flex justify-end"><CopyButton text={JSON.stringify({ website_id: w.id, slug: w.slug })} label="Copy identifiers" /></div>
        </div>
      </Modal>
    </div>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return <div className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-[150px_1fr]"><dt className="text-[12px] font-medium text-[var(--ink-3)]">{k}</dt><dd>{children}</dd></div>;
}
function KV({ k, children }: { k: string; children: React.ReactNode }) {
  return <div><dt className="text-[11.5px] font-medium uppercase tracking-[0.05em] text-[var(--ink-3)]">{k}</dt><dd className="mt-0.5">{children}</dd></div>;
}
