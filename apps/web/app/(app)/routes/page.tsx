'use client';

import * as React from 'react';
import Link from 'next/link';
import { Globe, RefreshCw } from 'lucide-react';
import { api } from '@/lib/client';
import { Badge, Banner, EmptyState, Spinner, StatusBadge, fmtTime } from '@/components/ui';

interface Route { id: string; websiteId: string; websiteName: string | null; hostname: string; port: number; state: string; approvalRequired: boolean; approvalRef: string | null; publishedAt: string | null; lastError: string | null; createdAt: string }
interface Data { items: Route[]; cloudflare: { enabled: boolean; requireApproval: boolean; baseDomains: string[] } }

export default function RoutesPage() {
  const [data, setData] = React.useState<Data | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [drift, setDrift] = React.useState<Array<{ hostname: string; issue: string }> | null>(null);

  const load = React.useCallback(async () => {
    const r = await api<Data & { error?: { message?: string } }>('/api/routes');
    if (!r.ok) { setError(r.data?.error?.message ?? 'Could not load routes'); return; }
    setError(null); setData(r.data);
  }, []);
  React.useEffect(() => { void load(); }, [load]);

  async function act(id: string, action: 'approve' | 'unpublish') {
    setBusy(id + action); setError(null); setNotice(null);
    const r = action === 'approve'
      ? await api<{ operation_id?: string; error?: { message?: string } }>(`/api/routes/${id}/approve`, { method: 'POST', json: { approvalRef: 'dashboard-approval' } })
      : await api<{ operation_id?: string; error?: { message?: string } }>(`/api/routes/${id}/unpublish`, { method: 'POST', json: {} });
    setBusy(null);
    if (!r.ok) { setError(r.data?.error?.message ?? 'Action failed'); return; }
    setNotice(action === 'approve' ? 'Publishing started — the operation runs in the background. Refresh in a moment.' : 'Unpublishing started.');
    setTimeout(() => { void load(); }, 1500);
  }

  async function reconcile(fix: boolean) {
    setBusy('reconcile'); setError(null);
    const r = await api<{ drift?: Array<{ hostname: string; issue: string }>; fixed?: boolean; error?: { message?: string } }>('/api/routes/reconcile', { method: 'POST', json: { fix } });
    setBusy(null);
    if (!r.ok) { setError(r.data?.error?.message ?? 'Reconcile failed'); return; }
    setDrift(r.data.drift ?? []); if (r.data.fixed) setTimeout(() => { void load(); }, 1000);
  }

  if (error && !data) return <Banner tone="err">{error}</Banner>;
  if (!data) return <div className="flex items-center gap-2 py-16 text-sm text-[var(--ink-3)]"><Spinner /> Loading routes…</div>;
  const cf = data.cloudflare;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Cloudflare routes</h1>
          <p className="mt-1 max-w-2xl text-[13.5px] text-[var(--ink-2)]">Hostname → local service mappings published through the existing remotely-managed Cloudflare Tunnel. Publishing is gated by explicit approval; unpublishing removes both the tunnel rule and the DNS record.</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => void reconcile(false)}><RefreshCw className="h-3.5 w-3.5" /> Check drift</button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy || !cf.enabled} onClick={() => void reconcile(true)}>Reconcile</button>
        </div>
      </div>

      {!cf.enabled ? <Banner tone="warn" title="Cloudflare publishing is not enabled">Set <span className="mono">CLOUDFLARE_ENABLED=true</span> with <span className="mono">CF_API_TOKEN</span>, <span className="mono">CF_ACCOUNT_ID</span>, <span className="mono">CF_TUNNEL_ID</span> and <span className="mono">CF_ZONE_ID</span> to route hostnames. Routes can still be requested and approved locally; tunnel + DNS changes run once configured.</Banner> : null}
      {error ? <Banner tone="err">{error}</Banner> : null}
      {notice ? <Banner tone="info">{notice}</Banner> : null}
      {drift ? (
        <Banner tone={drift.length ? 'warn' : 'ok'} title={drift.length ? `${drift.length} route(s) drifted` : 'No drift — tunnel configuration matches active routes'} action={<button type="button" className="btn btn-ghost btn-sm" onClick={() => setDrift(null)}>Dismiss</button>}>
          {drift.length ? <ul className="mt-1 list-disc pl-4">{drift.map((d, i) => <li key={i}><span className="mono">{d.hostname}</span> — {d.issue}</li>)}</ul> : null}
        </Banner>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-[var(--ink-3)]">
        <Badge tone={cf.enabled ? 'ok' : 'warn'}>Cloudflare API: {cf.enabled ? 'enabled' : 'disabled'}</Badge>
        <Badge tone={cf.requireApproval ? 'info' : 'warn'}>Approval required: {cf.requireApproval ? 'yes' : 'no'}</Badge>
        {cf.baseDomains.length ? <span>Allowed domains: <span className="mono">{cf.baseDomains.join(', ')}</span></span> : null}
      </div>

      {data.items.length === 0 ? (
        <EmptyState icon={<Globe className="h-7 w-7" />} title="No routes yet">Publish a healthy deployment from its workspace to create a route.</EmptyState>
      ) : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[var(--line)] bg-[var(--surface-2)] text-[11.5px] uppercase tracking-[0.05em] text-[var(--ink-3)]">
                <tr><th scope="col" className="px-4 py-2.5 font-medium">Hostname</th><th scope="col" className="px-4 py-2.5 font-medium">Target</th><th scope="col" className="px-4 py-2.5 font-medium">Website</th><th scope="col" className="px-4 py-2.5 font-medium">State</th><th scope="col" className="px-4 py-2.5 font-medium">Published</th><th scope="col" className="px-4 py-2.5 text-right font-medium">Actions</th></tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {data.items.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5"><span className="mono font-medium">{r.hostname}</span>{r.lastError ? <p className="mt-0.5 max-w-xs truncate text-[11.5px] text-[var(--err)]" title={r.lastError}>{r.lastError}</p> : null}</td>
                    <td className="px-4 py-2.5 mono text-[12px] text-[var(--ink-2)]">localhost:{r.port}</td>
                    <td className="px-4 py-2.5"><Link href={`/websites/${r.websiteId}`} className="underline-offset-4 hover:underline">{r.websiteName ?? r.websiteId}</Link></td>
                    <td className="px-4 py-2.5"><StatusBadge status={r.state} /></td>
                    <td className="px-4 py-2.5 text-[12px] text-[var(--ink-3)]">{r.publishedAt ? fmtTime(r.publishedAt) : '—'}{r.approvalRef ? <span className="block text-[11px]">approved: {r.approvalRef}</span> : null}</td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {r.state === 'pending_approval' || r.state === 'failed' ? <button type="button" className="btn btn-accent btn-sm" disabled={!!busy} onClick={() => void act(r.id, 'approve')}>{busy === r.id + 'approve' ? 'Publishing…' : 'Approve & publish'}</button> : null}
                      {r.state === 'active' ? <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => void act(r.id, 'unpublish')}>{busy === r.id + 'unpublish' ? 'Removing…' : 'Unpublish'}</button> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
