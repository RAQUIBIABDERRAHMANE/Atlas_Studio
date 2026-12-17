'use client';

import * as React from 'react';
import { api } from '@/lib/client';
import { Badge, Spinner, cx } from '@/components/ui';

interface Item { name: string; version: string; title: string; category: string; description: string; variants?: Array<{ name: string; description: string }>; props?: Array<{ name: string; type: string; required?: boolean; description: string }>; responsive?: string; accessibility?: string[]; docs?: string; example?: string; tags?: string[]; dependencies?: Array<{ name: string; range: string }>; schemaPackages?: Array<{ name: string; range: string }>; routes?: Array<{ method: string; path: string; description: string; auth: string }>; entities?: Array<{ name: string; table: string; fields: number }>; migrations?: Array<{ id: string; description: string; destructive: boolean }> }

export function RegistryBrowser({ kind }: { kind: 'components' | 'modules' | 'schemas' }) {
  const [items, setItems] = React.useState<Item[] | null>(null);
  const [query, setQuery] = React.useState('');
  const [category, setCategory] = React.useState('');
  const [open, setOpen] = React.useState<string | null>(null);

  React.useEffect(() => { void api<{ items?: Item[] }>(`/api/registries/${kind}`).then((r) => setItems(r.data?.items ?? [])); }, [kind]);

  const filtered = (items ?? []).filter((i) => {
    if (category && (i.category ?? '') !== category) return false;
    if (query) { const hay = `${i.name} ${i.title} ${i.description} ${(i.tags ?? []).join(' ')}`.toLowerCase(); if (!hay.includes(query.toLowerCase())) return false; }
    return true;
  });
  const cats = [...new Set((items ?? []).map((i) => i.category).filter(Boolean))];
  const title = kind === 'components' ? 'Frontend components' : kind === 'modules' ? 'Backend modules' : 'Database schemas';
  const blurb = kind === 'components'
    ? 'Reusable React + Tailwind components the generator copies into a website. The AI selects from these before any custom code.'
    : kind === 'modules'
      ? 'Versioned backend modules providing Fastify routes, validation, permissions, database tables and admin resources.'
      : 'Reusable PostgreSQL schema packages with entities, constraints, indexes and ordered SQL migrations.';

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="text-[22px] font-semibold tracking-[-0.02em]">{title}</h1>
        <p className="mt-1 max-w-2xl text-[13.5px] text-[var(--ink-2)]">{blurb}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Filter" placeholder={`Filter ${title.toLowerCase()}`} className="field w-64" value={query} onChange={(e) => setQuery(e.target.value)} />
        {cats.length > 0 ? <div className="flex flex-wrap gap-1"><button type="button" className="tab" data-active={category === ''} onClick={() => setCategory('')}>All</button>{cats.map((c) => <button key={c} type="button" className="tab capitalize" data-active={category === c} onClick={() => setCategory(c)}>{c}</button>)}</div> : null}
        <span className="ml-auto text-[12px] text-[var(--ink-3)] tabular">{items ? `${filtered.length} of ${items.length}` : ''}</span>
      </div>
      {items === null ? <div className="flex items-center gap-2 py-10 text-sm text-[var(--ink-3)]"><Spinner /> Loading…</div> : (
        <div className="flex flex-col gap-2">
          {filtered.map((i) => {
            const isOpen = open === i.name;
            return (
              <div key={i.name} className="card overflow-hidden">
                <button type="button" className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-[var(--surface-2)]" onClick={() => setOpen(isOpen ? null : i.name)} aria-expanded={isOpen}>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2"><span className="text-[13.5px] font-semibold">{i.title ?? i.name}</span><span className="mono text-[11.5px] text-[var(--ink-3)]">{i.name} · v{i.version}</span>{i.category ? <Badge tone="neutral" dot={false}>{i.category}</Badge> : null}</div>
                    <p className="mt-1 text-[13px] text-[var(--ink-2)]">{i.description}</p>
                  </div>
                  <span className="text-[12px] text-[var(--ink-3)]">{isOpen ? 'Hide' : 'Details'}</span>
                </button>
                {isOpen ? (
                  <div className="grid grid-cols-1 gap-5 border-t border-[var(--line)] bg-[var(--surface-2)] p-4 text-[12.5px] md:grid-cols-2">
                    <div>
                      {i.props?.length ? <><p className="mb-1.5 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-[var(--ink-3)]">Props</p><ul className="flex flex-col gap-1">{i.props.map((p) => <li key={p.name}><span className="mono">{p.name}</span> <span className="text-[var(--ink-3)]">: {p.type}{p.required ? ' (required)' : ''}</span> — {p.description}</li>)}</ul></> : null}
                      {i.variants?.length ? <><p className="mb-1.5 mt-3 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-[var(--ink-3)]">Variants</p><div className="flex flex-wrap gap-1.5">{i.variants.map((v) => <Badge key={v.name} tone="neutral" dot={false}>{v.name}</Badge>)}</div></> : null}
                      {i.routes?.length ? <><p className="mb-1.5 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-[var(--ink-3)]">API routes</p><ul className="flex flex-col gap-1">{i.routes.map((r) => <li key={r.method + r.path}><span className="mono font-medium">{r.method}</span> <span className="mono">{r.path}</span> <span className="text-[var(--ink-3)]">· {r.auth}</span><span className="block text-[var(--ink-3)]">{r.description}</span></li>)}</ul></> : null}
                      {i.entities?.length ? <><p className="mb-1.5 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-[var(--ink-3)]">Entities</p><ul className="flex flex-col gap-1">{i.entities.map((e) => <li key={e.name}><span className="font-medium">{e.name}</span> <span className="mono text-[var(--ink-3)]">{e.table}</span> · {e.fields} fields</li>)}</ul></> : null}
                      {i.dependencies?.length ? <><p className="mb-1.5 mt-3 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-[var(--ink-3)]">Dependencies</p><div className="flex flex-wrap gap-1.5">{i.dependencies.map((d) => <Badge key={d.name} tone="neutral" dot={false}>{d.name}@{d.range}</Badge>)}</div></> : null}
                      {i.schemaPackages?.length ? <><p className="mb-1.5 mt-3 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-[var(--ink-3)]">Schema packages</p><div className="flex flex-wrap gap-1.5">{i.schemaPackages.map((d) => <Badge key={d.name} tone="neutral" dot={false}>{d.name}@{d.range}</Badge>)}</div></> : null}
                      {i.migrations?.length ? <><p className="mb-1.5 mt-3 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-[var(--ink-3)]">Migrations</p><ul className="flex flex-col gap-1">{i.migrations.map((m) => <li key={m.id}><span className="mono">{m.id}</span> <span className="text-[var(--ink-3)]">· {m.destructive ? 'destructive (requires approval)' : 'non-destructive'}</span></li>)}</ul></> : null}
                    </div>
                    <div>
                      {i.docs ? <><p className="mb-1.5 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-[var(--ink-3)]">Usage</p><p className="leading-relaxed text-[var(--ink-2)]">{i.docs}</p></> : null}
                      {i.example ? <><p className="mb-1.5 mt-3 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-[var(--ink-3)]">Example</p><pre className="scroll-thin overflow-auto rounded-md bg-[#1a1a18] p-3 text-[11.5px] text-[#e8e6df]">{i.example}</pre></> : null}
                      {i.responsive ? <p className="mt-3"><span className="font-medium">Responsive:</span> <span className="text-[var(--ink-2)]">{i.responsive}</span></p> : null}
                      {i.accessibility?.length ? <><p className="mb-1.5 mt-3 text-[11.5px] font-semibold uppercase tracking-[0.05em] text-[var(--ink-3)]">Accessibility</p><ul className="list-disc space-y-0.5 pl-4 text-[var(--ink-2)]">{i.accessibility.map((a, idx) => <li key={idx}>{a}</li>)}</ul></> : null}
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
          {filtered.length === 0 ? <p className={cx('py-10 text-center text-[13px] text-[var(--ink-3)]')}>Nothing matches this filter.</p> : null}
        </div>
      )}
    </div>
  );
}
