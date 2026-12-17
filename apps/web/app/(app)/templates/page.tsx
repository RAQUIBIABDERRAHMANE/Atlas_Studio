'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Search, Store, Boxes } from 'lucide-react';
import { api } from '@/lib/client';
import { Badge, Banner, EmptyState, Spinner, cx } from '@/components/ui';

interface Template { id: string; version: string; title: string; category: string; style: string; description: string; tags: string[]; docs: string; preview: { palette: string[]; typography: string; highlights: string[] }; modules: string[] }

export default function TemplatesPage() {
  const router = useRouter();
  const [items, setItems] = React.useState<Template[] | null>(null);
  const [categories, setCategories] = React.useState<string[]>([]);
  const [category, setCategory] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [selected, setSelected] = React.useState<Template | null>(null);
  const [name, setName] = React.useState('');
  const [creating, setCreating] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    const qs = new URLSearchParams(); if (query) qs.set('query', query); if (category) qs.set('category', category);
    const r = await api<{ items?: Template[]; categories?: string[] }>(`/api/templates?${qs.toString()}`);
    if (r.ok) { setItems(r.data.items ?? []); setCategories(r.data.categories ?? []); }
  }, [query, category]);

  React.useEffect(() => { void load(); }, [load]);

  async function useTemplate() {
    if (!selected) return;
    setCreating(true); setError(null);
    const r = await api<{ website?: { id: string }; error?: { message?: string } }>(`/api/templates/${selected.id}/use`, { method: 'POST', json: { name: name.trim() || selected.title, slug: undefined } });
    setCreating(false);
    if (!r.ok || !r.data.website) { setError(r.data?.error?.message ?? 'Could not create from template'); return; }
    router.push(`/websites/${r.data.website.id}`);
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Templates</h1>
        <p className="mt-1 max-w-2xl text-[13.5px] text-[var(--ink-2)]">Curated, versioned starting points. Each defines pages, design tokens, components, backend modules and database schemas — pinned per website when used.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-3)]" aria-hidden="true" />
          <input aria-label="Search templates" placeholder="Search templates, tags, industries" className="field !pl-8 w-72" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" className={cx('tab', category === '' && '!border !border-[var(--line)] bg-white')} data-active={category === ''} onClick={() => setCategory('')}>All</button>
          {categories.map((c) => <button key={c} type="button" className="tab capitalize" data-active={category === c} onClick={() => setCategory(c)}>{c}</button>)}
        </div>
      </div>
      {items === null ? <div className="flex items-center gap-2 py-10 text-sm text-[var(--ink-3)]"><Spinner /> Loading templates…</div> : items.length === 0 ? (
        <EmptyState icon={<Store className="h-7 w-7" />} title="No templates match">Try another search or category.</EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {items.map((t) => (
            <article key={t.id} className="card flex flex-col overflow-hidden">
              <div className="flex h-28 items-end gap-1.5 p-4" style={{ background: `linear-gradient(135deg, ${t.preview.palette[1] ?? '#f5f5f5'} 0%, ${t.preview.palette[3] ?? '#ececec'} 100%)` }} aria-hidden="true">
                {t.preview.palette.slice(0, 4).map((c, i) => <span key={i} className="h-6 w-6 rounded-full border border-black/10" style={{ background: c }} />)}
              </div>
              <div className="flex flex-1 flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-[15px] font-semibold leading-snug">{t.title}</h2>
                  <Badge tone="neutral" dot={false}>v{t.version}</Badge>
                </div>
                <p className="mt-1 text-[12px] capitalize text-[var(--ink-3)]">{t.category} · {t.style} · {t.preview.typography}</p>
                <p className="mt-2 text-[13px] text-[var(--ink-2)]">{t.description}</p>
                <div className="mt-3 flex flex-wrap gap-1">{t.tags.slice(0, 5).map((tag) => <Badge key={tag} tone="neutral" dot={false}>#{tag}</Badge>)}</div>
                <div className="mt-4 flex items-center justify-between border-t border-[var(--line)] pt-3">
                  <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--ink-3)]"><Boxes className="h-3.5 w-3.5" aria-hidden="true" /> {t.modules.length} modules</span>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => { setSelected(t); setName(t.title); setError(null); }}>Use template</button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {selected ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/35 p-4 pt-[8vh]" onMouseDown={(e) => { if (e.target === e.currentTarget) setSelected(null); }}>
          <div role="dialog" aria-modal="true" aria-label={`Use ${selected.title}`} className="card w-full max-w-lg shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--line)] px-5 py-3.5"><h2 className="text-[15px] font-semibold">Use “{selected.title}”</h2><button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected(null)}>Close</button></div>
            <div className="flex flex-col gap-4 p-5">
              <p className="text-[13px] text-[var(--ink-2)]">{selected.docs}</p>
              <div className="rounded-md bg-[var(--surface-2)] p-3 text-[12.5px]"><p className="font-medium">Included modules</p><p className="mt-1 text-[var(--ink-2)]">{selected.modules.join(', ')}</p><p className="mt-2 font-medium">Highlights</p><ul className="mt-1 list-disc pl-4 text-[var(--ink-2)]">{selected.preview.highlights.map((h) => <li key={h}>{h}</li>)}</ul></div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="tpl-name" className="text-[12px] font-medium text-[var(--ink-2)]">Website name</label>
                <input id="tpl-name" className="field" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              {error ? <Banner tone="err">{error}</Banner> : null}
              <div className="flex justify-end gap-2">
                <button type="button" className="btn btn-secondary" onClick={() => setSelected(null)}>Cancel</button>
                <button type="button" className="btn btn-primary" disabled={creating || !name.trim()} onClick={() => void useTemplate()}>{creating ? 'Creating…' : 'Create website'}</button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
