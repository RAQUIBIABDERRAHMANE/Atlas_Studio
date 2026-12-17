'use client';

import * as React from 'react';
import { api } from '@/lib/client';
import { Badge, Banner, Spinner } from '@/components/ui';

interface SettingsData {
  ports: { rangeStart: number; rangeEnd: number; reserved: number[] };
  cloudflare: { enabled: boolean; configured: boolean; requireApproval: boolean; baseDomains: string[]; zoneConfigured: boolean };
  docker: { enabled: boolean; network: string };
  preview: { mode: string; ttlMinutes: number };
  ai: { provider: string };
}

function Item({ label, children, ok }: { label: string; children: React.ReactNode; ok?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-[var(--line)] px-4 py-3 last:border-b-0">
      <dt className="text-[13px] font-medium text-[var(--ink-2)]">{label}</dt>
      <dd className="text-right text-[13px]">{ok !== undefined ? <Badge tone={ok ? 'ok' : 'warn'} className="mr-2">{ok ? 'ready' : 'not configured'}</Badge> : null}{children}</dd>
    </div>
  );
}

export default function SettingsPage() {
  const [data, setData] = React.useState<SettingsData | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [audit, setAudit] = React.useState<Array<Record<string, unknown>> | null>(null);

  React.useEffect(() => {
    void api<SettingsData & { error?: { message?: string } }>('/api/settings').then((r) => { if (r.ok) setData(r.data); else setError(r.data?.error?.message ?? 'Could not load settings'); });
    void api<{ items?: Array<Record<string, unknown>> }>('/api/audit').then((r) => { if (r.ok) setAudit(r.data.items ?? []); });
  }, []);

  if (error) return <Banner tone="err">{error}</Banner>;
  if (!data) return <div className="flex items-center gap-2 py-16 text-sm text-[var(--ink-3)]"><Spinner /> Loading settings…</div>;
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Settings</h1>
        <p className="mt-1 max-w-2xl text-[13.5px] text-[var(--ink-2)]">Environment-driven configuration of this WebFactory instance. Secrets are read from the server environment only and are never sent to browsers or MCP clients.</p>
      </div>
      <dl className="card overflow-hidden">
        <Item label="Port range"><span className="mono">{data.ports.rangeStart}–{data.ports.rangeEnd}</span></Item>
        <Item label="Reserved ports"><span className="mono">{data.ports.reserved.length ? data.ports.reserved.join(', ') : 'none'}</span></Item>
        <Item label="Docker deployment manager" ok={data.docker.enabled}>network <span className="mono">{data.docker.network}</span></Item>
        <Item label="Preview mode"><span className="mono">{data.preview.mode}</span> · expires after {data.preview.ttlMinutes} min</Item>
        <Item label="Cloudflare publishing" ok={data.cloudflare.configured && data.cloudflare.enabled}>{data.cloudflare.enabled ? 'enabled' : 'disabled'} · API {data.cloudflare.configured ? 'configured' : 'missing credentials'} · zone {data.cloudflare.zoneConfigured ? 'configured' : 'not set'}</Item>
        <Item label="Publish approval">{data.cloudflare.requireApproval ? 'Explicit approval required (recommended)' : 'Approval not required'}</Item>
        <Item label="Allowed hostname domains"><span className="mono">{data.cloudflare.baseDomains.length ? data.cloudflare.baseDomains.join(', ') : 'any valid subdomain'}</span></Item>
        <Item label="AI provider"><span className="mono">{data.ai.provider}</span>{data.ai.provider === 'none' ? ' · deterministic planner' : ''}</Item>
      </dl>

      <section className="card overflow-hidden">
        <header className="border-b border-[var(--line)] px-4 py-3"><h2 className="text-[14px] font-semibold">Recent audit events</h2></header>
        {audit === null ? <div className="flex items-center gap-2 px-4 py-6 text-sm text-[var(--ink-3)]"><Spinner /> Loading…</div> : audit.length === 0 ? <p className="px-4 py-6 text-[13px] text-[var(--ink-3)]">No audit events recorded yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12.5px]">
              <thead className="border-b border-[var(--line)] bg-[var(--surface-2)] text-[11px] uppercase tracking-[0.05em] text-[var(--ink-3)]"><tr><th scope="col" className="px-4 py-2 font-medium">Time</th><th scope="col" className="px-4 py-2 font-medium">Actor</th><th scope="col" className="px-4 py-2 font-medium">Action</th><th scope="col" className="px-4 py-2 font-medium">Target</th><th scope="col" className="px-4 py-2 font-medium">Result</th></tr></thead>
              <tbody className="divide-y divide-[var(--line)]">
                {audit.slice(0, 50).map((e, i) => (
                  <tr key={String(e.id ?? i)}>
                    <td className="whitespace-nowrap px-4 py-2 text-[var(--ink-3)]">{e.created_at ? new Date(String(e.created_at)).toLocaleString() : '—'}</td>
                    <td className="px-4 py-2">{String(e.actor_email ?? 'system')}</td>
                    <td className="px-4 py-2 mono text-[12px]">{String(e.action)}</td>
                    <td className="px-4 py-2 mono text-[11.5px] text-[var(--ink-3)]">{String(e.target_type)} {String(e.target_id)}</td>
                    <td className="px-4 py-2"><Badge tone={e.result === 'ok' ? 'ok' : 'warn'}>{String(e.result)}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
