'use client';

import * as React from 'react';
import Link from 'next/link';
import { Network, Plus, X } from 'lucide-react';
import { api } from '@/lib/client';
import { Badge, Banner, EmptyState, ProgressBar, Spinner, StatusBadge, fmtTime } from '@/components/ui';

interface PortData {
  range: { start: number; end: number };
  reservations: Array<{ port: number; purpose: string; websiteId: string | null; websiteName?: string | null; deploymentId: string | null; previewId: string | null; state: string; reservedAt: string }>;
  reservedPorts: number[];
  utilization: { total: number; allocated: number; reservedConfig: number; free: number; utilizationPct: number };
}

export default function PortsPage() {
  const [data, setData] = React.useState<PortData | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [input, setInput] = React.useState('');
  const [saving, setSaving] = React.useState(false);

  const load = React.useCallback(async () => {
    const r = await api<PortData & { error?: { message?: string } }>('/api/ports');
    if (!r.ok) { setError(r.data?.error?.message ?? 'Could not load ports'); return; }
    setError(null); setData(r.data);
  }, []);
  React.useEffect(() => { void load(); const t = setInterval(() => { void load(); }, 5000); return () => clearInterval(t); }, [load]);

  async function saveReserved(ports: number[]) {
    setSaving(true);
    const r = await api<{ reservedPorts?: number[]; error?: { message?: string } }>('/api/ports/reserved', { method: 'PUT', json: { ports } });
    setSaving(false);
    if (!r.ok) { setError(r.data?.error?.message ?? 'Could not update reserved ports'); return; }
    await load();
  }
  function addReserved() {
    if (!data) return;
    const n = Number.parseInt(input.trim(), 10);
    if (!Number.isFinite(n) || n < 1 || n > 65535) { setError('Enter a valid port number (1–65535)'); return; }
    setInput(''); void saveReserved([...data.reservedPorts, n]);
  }

  if (error) return <Banner tone="err">{error}</Banner>;
  if (!data) return <div className="flex items-center gap-2 py-16 text-sm text-[var(--ink-3)]"><Spinner /> Loading ports…</div>;
  const u = data.utilization;
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Ports</h1>
        <p className="mt-1 max-w-2xl text-[13.5px] text-[var(--ink-2)]">Persistent reservations in the {data.range.start}–{data.range.end} range. Allocation is transactional, skips the reserved list, and revalidates OS-level availability before a container starts. Ports are released only after confirmed teardown.</p>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="card px-4 py-3"><p className="text-[11.5px] uppercase tracking-[0.06em] text-[var(--ink-3)]">Range size</p><p className="mt-1 text-[24px] font-semibold tabular">{u.total}</p><p className="text-[12px] text-[var(--ink-3)]">{data.range.start} – {data.range.end}</p></div>
        <div className="card px-4 py-3"><p className="text-[11.5px] uppercase tracking-[0.06em] text-[var(--ink-3)]">Allocated</p><p className="mt-1 text-[24px] font-semibold tabular">{u.allocated}</p><p className="text-[12px] text-[var(--ink-3)]">utilization {u.utilizationPct}%</p></div>
        <div className="card px-4 py-3"><p className="text-[11.5px] uppercase tracking-[0.06em] text-[var(--ink-3)]">Free</p><p className="mt-1 text-[24px] font-semibold tabular">{u.free}</p><p className="text-[12px] text-[var(--ink-3)]">available to allocate</p></div>
        <div className="card px-4 py-3"><p className="text-[11.5px] uppercase tracking-[0.06em] text-[var(--ink-3)]">Reserved (excluded)</p><p className="mt-1 text-[24px] font-semibold tabular">{u.reservedConfig}</p><p className="text-[12px] text-[var(--ink-3)]">never auto-allocated</p></div>
      </div>
      <div className="card px-4 py-3"><ProgressBar value={u.utilizationPct} /><p className="mt-1.5 text-[12px] text-[var(--ink-3)]">{u.allocated} of {u.total} ports allocated in range</p></div>

      <div className="card overflow-hidden">
        <header className="border-b border-[var(--line)] px-4 py-3"><h2 className="text-[14px] font-semibold">Active reservations</h2></header>
        {data.reservations.length === 0 ? <div className="p-4"><EmptyState icon={<Network className="h-6 w-6" />} title="No ports allocated">Deploying or previewing a website reserves a port here.</EmptyState></div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[var(--line)] bg-[var(--surface-2)] text-[11.5px] uppercase tracking-[0.05em] text-[var(--ink-3)]">
                <tr><th scope="col" className="px-4 py-2.5 font-medium">Port</th><th scope="col" className="px-4 py-2.5 font-medium">Purpose</th><th scope="col" className="px-4 py-2.5 font-medium">Website</th><th scope="col" className="px-4 py-2.5 font-medium">State</th><th scope="col" className="px-4 py-2.5 font-medium">Reserved</th></tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {data.reservations.map((r) => (
                  <tr key={r.port}>
                    <td className="px-4 py-2.5 mono font-medium tabular">{r.port}</td>
                    <td className="px-4 py-2.5"><Badge tone={r.purpose === 'preview' ? 'info' : 'neutral'} dot={false}>{r.purpose}</Badge></td>
                    <td className="px-4 py-2.5">{r.websiteId ? <Link href={`/websites/${r.websiteId}`} className="font-medium underline-offset-4 hover:underline">{r.websiteName ?? r.websiteId}</Link> : <span className="text-[var(--ink-3)]">—</span>}</td>
                    <td className="px-4 py-2.5"><StatusBadge status={r.state} /></td>
                    <td className="px-4 py-2.5 text-[12px] text-[var(--ink-3)]">{fmtTime(r.reservedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card p-4">
        <h2 className="text-[14px] font-semibold">Excluded (reserved) ports</h2>
        <p className="mt-1 text-[13px] text-[var(--ink-2)]">Ports that must never be allocated — platform services, OpenBot, databases. Edited here or via the <span className="mono">ports_reserved_set</span> MCP tool.</p>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {data.reservedPorts.map((p) => (
            <span key={p} className="inline-flex items-center gap-1 rounded-full border border-[var(--line-strong)] bg-[var(--surface-2)] py-0.5 pl-2.5 pr-1 text-[12.5px] mono">{p}<button type="button" aria-label={`Remove reserved port ${p}`} className="rounded-full p-0.5 hover:bg-[#e4e3dd]" disabled={saving} onClick={() => void saveReserved(data.reservedPorts.filter((x) => x !== p))}><X className="h-3 w-3" /></button></span>
          ))}
          {data.reservedPorts.length === 0 ? <span className="text-[13px] text-[var(--ink-3)]">No reserved ports.</span> : null}
        </div>
        <div className="mt-3 flex items-center gap-2">
          <input aria-label="Add reserved port" placeholder="Port number" inputMode="numeric" className="field w-36" value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addReserved(); }} />
          <button type="button" className="btn btn-secondary btn-sm" disabled={saving || !input.trim()} onClick={addReserved}><Plus className="h-3.5 w-3.5" /> Add reserved port</button>
        </div>
      </div>
    </div>
  );
}
