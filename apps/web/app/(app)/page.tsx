'use client';

import * as React from 'react';
import Link from 'next/link';
import { ArrowRight, Building2, CircleAlert, Globe, Plus, Server, Store } from 'lucide-react';
import { api } from '@/lib/client';
import { Badge, Banner, EmptyState, ProgressBar, Spinner, StatusBadge, cx, fmtTime, timeAgo } from '@/components/ui';

interface Stats {
  websites: { total: number; healthy: number; published: number; draft: number; failed: number };
  deployments: { active: number; healthy: number; failed: number };
  operations: { running: number; failedRecently: number; recentCount: number };
  ports: { total: number; allocated: number; reservedConfig: number; free: number; utilizationPct: number };
  routes: { active: number; pendingApproval: number; failed: number };
  recentWebsites: Array<{ id: string; name: string; slug: string; status: string; type: string; updatedAt: string; port: number | null; hostname: string | null }>;
  recentOperations: Array<{ id: string; kind: string; status: string; stage: string; progress: number; websiteId: string | null; websiteName?: string | null; createdAt: string; finishedAt: string | null }>;
  counts: { templates: number; components: number; modules: number; schemas: number };
}

function Kpi({ label, value, sub, tone }: { label: string; value: string | number; sub?: string; tone?: 'err' | 'warn' | 'ok' }) {
  return (
    <div className="card px-4 py-3.5">
      <p className="text-[11.5px] font-medium uppercase tracking-[0.06em] text-[var(--ink-3)]">{label}</p>
      <p className={cx('mt-1 text-[26px] font-semibold leading-none tabular tracking-[-0.02em]', tone === 'err' ? 'text-[var(--err)]' : tone === 'warn' ? 'text-[var(--warn)]' : tone === 'ok' ? 'text-[var(--ok)]' : '')}>{value}</p>
      {sub ? <p className="mt-1.5 text-[12px] text-[var(--ink-3)]">{sub}</p> : null}
    </div>
  );
}

export default function OverviewPage() {
  const [stats, setStats] = React.useState<Stats | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let alive = true;
    const load = async () => {
      const r = await api<Stats & { error?: { message?: string } }>('/api/dashboard');
      if (!alive) return;
      if (!r.ok) { setError(r.data?.error?.message ?? 'Could not load the dashboard'); return; }
      setStats(r.data); setError(null);
    };
    void load();
    const t = setInterval(load, 5000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  if (error) return <Banner tone="err" title="Dashboard unavailable">{error}</Banner>;
  if (!stats) return <div className="flex items-center gap-2 py-16 text-sm text-[var(--ink-3)]"><Spinner /> Loading dashboard…</div>;

  const util = stats.ports;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Overview</h1>
          <p className="mt-1 text-[13.5px] text-[var(--ink-2)]">Live state of websites, deployments, builds, ports and public routes.</p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/websites?new=1" className="btn btn-primary"><Plus className="h-4 w-4" /> New website</Link>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Websites" value={stats.websites.total} sub={`${stats.websites.healthy} live · ${stats.websites.draft} draft${stats.websites.failed ? ` · ${stats.websites.failed} failed` : ''}`} tone={stats.websites.failed ? 'warn' : undefined} />
        <Kpi label="Active deployments" value={stats.deployments.active} sub={`${stats.deployments.healthy} healthy`} tone={stats.deployments.active - stats.deployments.healthy > 0 ? 'warn' : undefined} />
        <Kpi label="Operations running" value={stats.operations.running} sub={`${stats.operations.recentCount} in the last 7 days${stats.operations.failedRecently ? ` · ${stats.operations.failedRecently} failed (24h)` : ''}`} tone={stats.operations.failedRecently ? 'warn' : undefined} />
        <Kpi label="Public routes" value={stats.routes.active} sub={`${stats.routes.pendingApproval} awaiting approval${stats.routes.failed ? ` · ${stats.routes.failed} failed` : ''}`} tone={stats.routes.failed ? 'warn' : undefined} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className="card lg:col-span-2">
          <header className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
            <h2 className="flex items-center gap-2 text-[14px] font-semibold"><Building2 className="h-4 w-4 text-[var(--ink-3)]" /> Recent websites</h2>
            <Link href="/websites" className="text-[12.5px] font-medium text-[var(--ink-2)] underline-offset-4 hover:underline">All websites</Link>
          </header>
          {stats.recentWebsites.length === 0 ? (
            <div className="p-4"><EmptyState title="No websites yet" icon={<Building2 className="h-6 w-6" />} action={<Link href="/websites?new=1" className="btn btn-primary btn-sm">Create your first website</Link>}>Create one from a template or describe it in natural language — Atlas can do the same through MCP.</EmptyState></div>
          ) : (
            <ul className="divide-y divide-[var(--line)]">
              {stats.recentWebsites.map((w) => (
                <li key={w.id}>
                  <Link href={`/websites/${w.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-[var(--surface-2)]">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13.5px] font-medium">{w.name}</p>
                      <p className="mt-0.5 truncate text-[12px] text-[var(--ink-3)]">
                        {w.slug}
                        {w.port ? <span className="ml-2 mono text-[11.5px]">:{w.port}</span> : null}
                        {w.hostname ? <span className="ml-2">{w.hostname}</span> : null}
                      </p>
                    </div>
                    <StatusBadge status={w.status} />
                    <span className="hidden w-16 text-right text-[12px] text-[var(--ink-3)] sm:block">{timeAgo(w.updatedAt)}</span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-[var(--ink-3)]" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <header className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
            <h2 className="flex items-center gap-2 text-[14px] font-semibold"><Server className="h-4 w-4 text-[var(--ink-3)]" /> Port allocation</h2>
            <span className="text-[12px] text-[var(--ink-3)] tabular">{util.allocated} / {util.total}</span>
          </header>
          <div className="flex flex-col gap-4 p-4">
            <div>
              <div className="mb-1.5 flex items-baseline justify-between"><span className="text-[12.5px] text-[var(--ink-2)]">Utilization</span><span className="text-[18px] font-semibold tabular">{util.utilizationPct}%</span></div>
              <ProgressBar value={util.utilizationPct} />
            </div>
            <dl className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-md bg-[var(--surface-2)] px-2 py-2"><dt className="text-[11px] text-[var(--ink-3)]">Allocated</dt><dd className="mt-0.5 text-[16px] font-semibold tabular">{util.allocated}</dd></div>
              <div className="rounded-md bg-[var(--surface-2)] px-2 py-2"><dt className="text-[11px] text-[var(--ink-3)]">Free</dt><dd className="mt-0.5 text-[16px] font-semibold tabular">{util.free}</dd></div>
              <div className="rounded-md bg-[var(--surface-2)] px-2 py-2"><dt className="text-[11px] text-[var(--ink-3)]">Reserved</dt><dd className="mt-0.5 text-[16px] font-semibold tabular">{util.reservedConfig}</dd></div>
            </dl>
            <Link href="/ports" className="text-[12.5px] font-medium text-[var(--ink-2)] underline-offset-4 hover:underline">Manage ports & reservations →</Link>
          </div>
        </section>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className="card lg:col-span-2">
          <header className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
            <h2 className="text-[14px] font-semibold">Recent activity</h2>
            <Link href="/operations" className="text-[12.5px] font-medium text-[var(--ink-2)] underline-offset-4 hover:underline">All activity</Link>
          </header>
          {stats.recentOperations.length === 0 ? (
            <p className="px-4 py-8 text-center text-[13px] text-[var(--ink-3)]">No operations yet. Creating or building a website will show real pipeline steps here.</p>
          ) : (
            <ul className="divide-y divide-[var(--line)]">
              {stats.recentOperations.map((o) => (
                <li key={o.id} className="flex items-center gap-3 px-4 py-2.5">
                  <StatusBadge status={o.status} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium">{o.kind.replace(/\./g, ' ')}<span className="font-normal text-[var(--ink-3)]"> · {o.websiteName ?? o.websiteId ?? '—'}</span></p>
                    <p className="truncate text-[12px] text-[var(--ink-3)]">{o.stage.replace(/_/g, ' ')} · {o.progress}%</p>
                  </div>
                  <span className="shrink-0 text-[12px] text-[var(--ink-3)]">{timeAgo(o.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <header className="border-b border-[var(--line)] px-4 py-3"><h2 className="text-[14px] font-semibold">Reusable building blocks</h2></header>
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-b-[10px] bg-[var(--line)]">
            {[
              { href: '/templates', label: 'Templates', value: stats.counts.templates, icon: Store },
              { href: '/registries/components', label: 'Components', value: stats.counts.components, icon: Building2 },
              { href: '/registries/modules', label: 'Backend modules', value: stats.counts.modules, icon: Server },
              { href: '/registries/schemas', label: 'Schema packages', value: stats.counts.schemas, icon: Globe },
            ].map((c) => (
              <Link key={c.href} href={c.href} className="flex flex-col gap-1 bg-[var(--surface)] px-4 py-3.5 transition-colors hover:bg-[var(--surface-2)]">
                <c.icon className="h-4 w-4 text-[var(--ink-3)]" aria-hidden="true" />
                <span className="mt-1 text-[20px] font-semibold tabular">{c.value}</span>
                <span className="text-[12px] text-[var(--ink-3)]">{c.label}</span>
              </Link>
            ))}
          </div>
          <div className="border-t border-[var(--line)] px-4 py-3 text-[12px] leading-relaxed text-[var(--ink-3)]">
            Atlas drives the same capabilities through the MCP server (<span className="mono">npm run mcp</span>) — tools such as <span className="mono">website_create</span>, <span className="mono">website_generate</span>, <span className="mono">website_preview_start</span>, <span className="mono">website_deploy</span> and <span className="mono">website_publish</span>.
          </div>
        </section>
      </div>

      {stats.websites.failed > 0 ? (
        <Banner tone="warn" title={`${stats.websites.failed} website${stats.websites.failed === 1 ? '' : 's'} in a failed state`}>
          Open the website to review build logs and retry the last operation.
        </Banner>
      ) : null}
    </div>
  );
}
