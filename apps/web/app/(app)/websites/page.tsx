'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Plus, Search, Building2, Sparkles } from 'lucide-react';
import { api } from '@/lib/client';
import { Badge, Banner, EmptyState, Modal, Spinner, StatusBadge, cx, timeAgo } from '@/components/ui';

interface WebsiteRow { id: string; name: string; slug: string; type: string; status: string; description: string; updatedAt: string; port: number | null; hostname: string | null; templateId: string | null; blueprintVersion: number }
interface TemplateRow { id: string; title: string; category: string; description: string; tags: string[]; version: string }

function NewWebsiteModal({ open, onClose, templates }: { open: boolean; onClose: () => void; templates: TemplateRow[] }) {
  const router = useRouter();
  const [mode, setMode] = React.useState<'intent' | 'template'>('intent');
  const [name, setName] = React.useState('');
  const [intent, setIntent] = React.useState('');
  const [templateId, setTemplateId] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => { if (open && !templateId && templates[0]) setTemplateId(templates[0].id); }, [open, templates, templateId]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true); setError(null);
    const body = mode === 'intent'
      ? { name: name || undefined, intent: intent.trim() || undefined }
      : { name: name || undefined, templateId };
    const r = await api<{ website?: { id: string }; error?: { message?: string } }>('/api/websites', { method: 'POST', json: body });
    if (!r.ok || !r.data.website) { setError(r.data?.error?.message ?? 'Could not create the website'); setSubmitting(false); return; }
    router.push(`/websites/${r.data.website.id}?created=1`);
  }

  return (
    <Modal open={open} onClose={onClose} title="New website" wide>
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <div role="tablist" aria-label="Creation mode" className="inline-flex w-fit rounded-lg bg-[#ecebe6] p-1">
          <button type="button" role="tab" aria-selected={mode === 'intent'} data-active={mode === 'intent'} className="tab" onClick={() => setMode('intent')}>Describe it (AI)</button>
          <button type="button" role="tab" aria-selected={mode === 'template'} data-active={mode === 'template'} className="tab" onClick={() => setMode('template')}>Start from a template</button>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="nw-name" className="text-[12px] font-medium text-[var(--ink-2)]">Name <span className="font-normal text-[var(--ink-3)]">(optional — inferred from the prompt)</span></label>
          <input id="nw-name" className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Atlas Restaurant" />
        </div>
        {mode === 'intent' ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="nw-intent" className="text-[12px] font-medium text-[var(--ink-2)]">Describe the website you want</label>
            <textarea id="nw-intent" className="field" rows={4} value={intent} onChange={(e) => setIntent(e.target.value)} placeholder="Create a modern restaurant website called Atlas Restaurant. Use a premium design with a menu, reservations, customer authentication, and an admin dashboard." required />
            <p className="text-[12px] text-[var(--ink-3)]">The deterministic planner picks a curated template and modules from your description. Nothing leaves this server.</p>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="nw-template" className="text-[12px] font-medium text-[var(--ink-2)]">Template</label>
            <select id="nw-template" className="field" value={templateId} onChange={(e) => setTemplateId(e.target.value)} required>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.title} · v{t.version}</option>)}
            </select>
            {templateId ? <p className="text-[12px] text-[var(--ink-3)]">{templates.find((t) => t.id === templateId)?.description}</p> : null}
          </div>
        )}
        {error ? <Banner tone="err">{error}</Banner> : null}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={submitting} aria-busy={submitting || undefined}>{submitting ? <><Spinner /> Creating…</> : <><Sparkles className="h-4 w-4" /> Create website</>}</button>
        </div>
      </form>
    </Modal>
  );
}

function WebsitesInner() {
  const params = useSearchParams();
  const [items, setItems] = React.useState<WebsiteRow[] | null>(null);
  const [templates, setTemplates] = React.useState<TemplateRow[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [q, setQ] = React.useState('');
  const [status, setStatus] = React.useState('');
  const [showNew, setShowNew] = React.useState(params.get('new') === '1');

  const load = React.useCallback(async () => {
    const qs = new URLSearchParams();
    if (q) qs.set('q', q);
    if (status) qs.set('status', status);
    const r = await api<{ items?: WebsiteRow[]; error?: { message?: string } }>(`/api/websites?${qs.toString()}`);
    if (!r.ok || !r.data.items) { setError(r.data?.error?.message ?? 'Could not load websites'); setItems([]); return; }
    setError(null); setItems(r.data.items);
  }, [q, status]);

  React.useEffect(() => { void load(); }, [load]);
  React.useEffect(() => { void api<{ items?: TemplateRow[] }>('/api/templates').then((r) => setTemplates(r.data?.items ?? [])); }, []);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Websites</h1>
          <p className="mt-1 text-[13.5px] text-[var(--ink-2)]">Every website WebFactory manages — generated from blueprints, deployed in isolated containers.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setShowNew(true)}><Plus className="h-4 w-4" /> New website</button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-3)]" aria-hidden="true" />
          <input aria-label="Search websites" placeholder="Search by name or slug" className="field !pl-8 w-64" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select aria-label="Filter by status" className="field w-44" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {['draft', 'blueprint_validated', 'generating', 'preview_ready', 'generating', 'healthy', 'published', 'stopped', 'failed'].filter((v, i, a) => a.indexOf(v) === i).map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
        </select>
      </div>

      {error ? <Banner tone="err">{error}</Banner> : null}
      {items === null ? <div className="flex items-center gap-2 py-10 text-sm text-[var(--ink-3)]"><Spinner /> Loading websites…</div> : items.length === 0 ? (
        <EmptyState icon={<Building2 className="h-7 w-7" />} title={q || status ? 'No websites match these filters' : 'No websites yet'} action={!q && !status ? <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowNew(true)}><Plus className="h-4 w-4" /> New website</button> : undefined}>
          {q || status ? 'Try clearing the search or status filter.' : 'Create a website from a template or describe it in natural language.'}
        </EmptyState>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-[var(--line)] bg-[var(--surface-2)] text-[11.5px] uppercase tracking-[0.05em] text-[var(--ink-3)]">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-medium">Website</th>
                <th scope="col" className="hidden px-4 py-2.5 font-medium md:table-cell">Type</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Status</th>
                <th scope="col" className="hidden px-4 py-2.5 font-medium sm:table-cell">Port</th>
                <th scope="col" className="hidden px-4 py-2.5 font-medium lg:table-cell">Hostname</th>
                <th scope="col" className="px-4 py-2.5 text-right font-medium">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {items.map((w) => (
                <tr key={w.id} className="transition-colors hover:bg-[var(--surface-2)]">
                  <td className="px-4 py-3">
                    <Link href={`/websites/${w.id}`} className="block">
                      <span className="font-medium">{w.name}</span>
                      <span className="ml-2 text-[12px] text-[var(--ink-3)]">{w.slug}</span>
                    </Link>
                  </td>
                  <td className="hidden px-4 py-3 text-[var(--ink-2)] md:table-cell"><Badge tone="neutral" dot={false}>{w.type}</Badge></td>
                  <td className="px-4 py-3"><StatusBadge status={w.status} /></td>
                  <td className="hidden px-4 py-3 mono text-[12.5px] tabular sm:table-cell">{w.port ?? '—'}</td>
                  <td className="hidden px-4 py-3 lg:table-cell">{w.hostname ? <span className="text-[12.5px]">{w.hostname}</span> : <span className="text-[var(--ink-3)]">—</span>}</td>
                  <td className="px-4 py-3 text-right text-[12px] text-[var(--ink-3)]">{timeAgo(w.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <NewWebsiteModal open={showNew} onClose={() => setShowNew(false)} templates={templates} />
    </div>
  );
}

export default function WebsitesPage() {
  return (
    <React.Suspense fallback={<div className="py-10 text-sm text-[var(--ink-3)]">Loading…</div>}>
      <WebsitesInner />
    </React.Suspense>
  );
}
