'use client';

import * as React from 'react';
import Link from 'next/link';
import { Activity, RefreshCw } from 'lucide-react';
import { api } from '@/lib/client';
import { Badge, Banner, EmptyState, ProgressBar, Spinner, StatusBadge, fmtTime } from '@/components/ui';

interface Op { id: string; kind: string; websiteId: string | null; websiteName?: string | null; status: string; stage: string; progress: number; message: string; createdAt: string; finishedAt: string | null; error: { code: string; message: string } | null }

export default function OperationsPage() {
  const [items, setItems] = React.useState<Op[] | null>(null);
  const [total, setTotal] = React.useState(0);
  const [status, setStatus] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [expanded, setExpanded] = React.useState<string | null>(null);
  const [events, setEvents] = React.useState<Record<string, Array<{ stage: string; status: string; progress: number; message: string; created_at: string }>>>({});

  const load = React.useCallback(async () => {
    const qs = new URLSearchParams(); if (status) qs.set('status', status); qs.set('limit', '100');
    const r = await api<{ items?: Op[]; total?: number; error?: { message?: string } }>(`/api/operations?${qs.toString()}`);
    if (!r.ok) { setError(r.data?.error?.message ?? 'Could not load operations'); return; }
    setError(null); setItems(r.data.items ?? []); setTotal(r.data.total ?? 0);
  }, [status]);

  React.useEffect(() => { void load(); const t = setInterval(() => { void load(); }, 4000); return () => clearInterval(t); }, [load]);

  async function toggle(op: Op) {
    if (expanded === op.id) { setExpanded(null); return; }
    setExpanded(op.id);
    if (!events[op.id]) {
      const r = await api<{ events?: Array<{ stage: string; status: string; progress: number; message: string; created_at: string }> }>(`/api/operations/${op.id}`);
      if (r.ok) setEvents((e) => ({ ...e, [op.id]: r.data.events ?? [] }));
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Activity</h1>
          <p className="mt-1 text-[13.5px] text-[var(--ink-2)]">Operations from the dashboard and from Atlas (MCP) — every build, preview, deploy and publish, with its real stages and outcome.</p>
        </div>
        <div className="flex items-center gap-2">
          <select aria-label="Filter by state" className="field w-40" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All states</option>
            {['running', 'succeeded', 'failed', 'awaiting_approval', 'cancelled', 'queued'].map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
          </select>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()}><RefreshCw className="h-3.5 w-3.5" /> Refresh</button>
        </div>
      </div>
      {error ? <Banner tone="err">{error}</Banner> : null}
      {items === null ? <div className="flex items-center gap-2 py-10 text-sm text-[var(--ink-3)]"><Spinner /> Loading activity…</div> : items.length === 0 ? (
        <EmptyState icon={<Activity className="h-7 w-7" />} title="No operations yet">Operations are created whenever a website is generated, previewed, deployed, stopped, rolled back or published.</EmptyState>
      ) : (
        <div className="card overflow-hidden">
          <ul className="divide-y divide-[var(--line)]">
            {items.map((o) => (
              <li key={o.id}>
                <button type="button" className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-2)]" onClick={() => void toggle(o)} aria-expanded={expanded === o.id}>
                  <StatusBadge status={o.status} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium">{o.kind.replace(/\./g, ' ')} <span className="font-normal text-[var(--ink-3)]">· {o.websiteName ?? o.websiteId ?? '—'}</span></p>
                    <p className="truncate text-[12px] text-[var(--ink-3)]">{o.stage.replace(/_/g, ' ')} · {o.message || '—'}</p>
                  </div>
                  <div className="hidden w-28 shrink-0 sm:block"><ProgressBar value={o.progress} state={o.status} /></div>
                  <span className="hidden w-32 shrink-0 text-right text-[12px] text-[var(--ink-3)] md:block">{fmtTime(o.createdAt)}</span>
                </button>
                {expanded === o.id ? (
                  <div className="border-t border-[var(--line)] bg-[var(--surface-2)] px-4 py-3 text-[12.5px]">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className="mono text-[11.5px] text-[var(--ink-3)]">{o.id}</span>
                      {o.websiteId ? <Link className="font-medium underline-offset-4 hover:underline" href={`/websites/${o.websiteId}`}>Open website →</Link> : null}
                    </div>
                    {o.error ? <Banner tone="err" title={o.error.code}>{o.error.message}</Banner> : null}
                    <ol className="mt-2 flex flex-col gap-1">
                      {(events[o.id] ?? []).map((e, i) => (
                        <li key={i} className="flex items-start gap-2"><span className="w-16 shrink-0 text-[var(--ink-3)] tabular">{new Date(e.created_at).toLocaleTimeString()}</span><Badge tone={e.status === 'failed' ? 'err' : e.status === 'succeeded' ? 'ok' : 'neutral'} dot={false}>{e.progress}%</Badge><span className="min-w-0 flex-1">{e.message || e.stage.replace(/_/g, ' ')}</span></li>
                      ))}
                      {(events[o.id] ?? []).length === 0 ? <li className="text-[var(--ink-3)]">No stage events recorded.</li> : null}
                    </ol>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )}
      {items && total > items.length ? <p className="text-[12px] text-[var(--ink-3)]">Showing {items.length} of {total} operations.</p> : null}
    </div>
  );
}
