import type { AdminResourceDescriptor, Blueprint, ResolvedPlan } from '@webfactory/shared';
import { MODULE_BY_NAME } from '@webfactory/registry-modules';
import { tsStr, type WorkspaceWriter } from '../files.js';

/**
 * Admin dashboard generator (Feature 11).
 *
 * Generates a Next.js App Router admin area at `blueprint.admin.path` from the resolved
 * backend modules' admin resource descriptors:
 *   layout (session-gated) → overview (real stats) → resource list (search/filter/sort/pagination)
 *   → resource create/edit form → detail view.
 * Navigation is permission-aware: viewers see a "no access" notice; editors see list/detail
 * read-only; admins get create/edit/delete. The backend enforces the same rules again.
 */
export function emitAdmin(w: WorkspaceWriter, bp: Blueprint, plan: ResolvedPlan): void {
  if (!bp.admin.enabled || !bp.auth.enabled) {
    // No admin generated; ensure nothing references /admin.
    return;
  }
  const base = bp.admin.path.replace(/\/+$/, '') || '/admin';
  const dir = `app${base}`;

  const resources = resolvedResourceDescriptors(plan).filter((r) => r.visible !== false);
  const enabled = new Map(resources.map((r) => [r.resource, r]));
  const nav = resources
    .filter((r) => r.listed !== false)
    .map((r) => ({ resource: r.resource, label: r.label, href: `${base}/${r.resource}` }));

  // Client-side resource metadata (no functions; pure JSON).
  const clientResources = resources.map((r) => ({
    resource: r.resource,
    alias: r.alias,
    label: r.label,
    labelSingular: r.labelSingular,
    columns: r.columns,
    fields: r.fields.map((f) => ({ ...f, required: !!f.required })),
    searchFields: r.searchFields,
    filterFields: r.filterFields,
    defaultSort: r.defaultSort,
  }));

  w.write(
    'components/admin/admin-client.tsx',
    `'use client';
import * as React from 'react';
import { withBase } from '@/lib/base';

export interface AdminColumn { name: string; label: string; type: string; }
export interface AdminField { name: string; label: string; type: string; required?: boolean; options?: string[]; reference?: string; placeholder?: string; }
export interface AdminResource {
  resource: string; alias?: string; label: string; labelSingular: string;
  columns: AdminColumn[]; fields: AdminField[]; searchFields: string[];
  filterFields: Array<{ name: string; label: string; options?: string[] }>;
  defaultSort: { field: string; order: 'asc' | 'desc' };
}
export interface AdminUser { id: string; email: string; name: string; role: string; }

const BASE = withBase(${tsStr(base)});

export function formatCell(value: unknown, type: string): string {
  if (value === null || value === undefined || value === '') return '—';
  if (type === 'money') return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(value) / 100);
  if (type === 'boolean') return value ? 'Yes' : 'No';
  if (type === 'date') { const d = new Date(String(value)); return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleDateString(); }
  if (type === 'datetime') { const d = new Date(String(value)); return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString(); }
  return String(value);
}

async function api<T>(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: T }> {
  // Only declare a JSON body when one is actually sent: Fastify rejects an empty body with a JSON content type
  // ("Body cannot be empty when content-type is set to 'application/json'"), which breaks DELETE requests.
  const headers: Record<string, string> = { ...((init?.headers as Record<string, string> | undefined) ?? {}) };
  if (init?.body !== undefined && init?.body !== null && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const res = await fetch(withBase(path), { credentials: 'same-origin', ...init, headers });
  const data = (await res.json().catch(() => ({}))) as T;
  return { ok: res.ok, status: res.status, data };
}

export function AdminShell({ user, resources, title, children }: { user: AdminUser; resources: AdminResource[]; title: string; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  const path = typeof window !== 'undefined' ? window.location.pathname : '';
  const canWrite = user.role === 'admin';
  return (
    <div className="min-h-screen bg-[var(--wf-muted)]">
      <header className="border-b border-[var(--wf-border)] bg-[var(--wf-background)]">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <a href={BASE} className="text-sm font-bold tracking-tight sm:text-base">{title}</a>
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden text-[var(--wf-muted-foreground)] sm:inline">{user.name || user.email} · <span className="font-medium text-[var(--wf-foreground)]">{user.role}</span></span>
            <a href={withBase('/')} className="underline-offset-4 hover:underline">View site</a>
            <button type="button" onClick={async () => { await fetch(withBase('/api/auth/logout'), { method: 'POST', credentials: 'same-origin' }); window.location.href = withBase('/'); }} className="rounded-md border border-[var(--wf-border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--wf-muted)]">Sign out</button>
            <button type="button" className="rounded-md border border-[var(--wf-border)] px-2.5 py-1.5 text-xs md:hidden" aria-expanded={open} onClick={() => setOpen((v) => !v)}>Menu</button>
          </div>
        </div>
      </header>
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 md:flex-row">
        <nav aria-label="Admin" className={\`\${open ? 'block' : 'hidden'} md:block md:w-52 md:shrink-0\`}>
          <ul className="flex flex-col gap-1">
            <li><a href={BASE} className={\`block rounded-md px-3 py-2 text-sm font-medium \${path === BASE ? 'bg-[var(--wf-primary)] text-[var(--wf-primary-foreground)]' : 'hover:bg-[var(--wf-muted)]'}\`}>Overview</a></li>
            {resources.map((r) => (
              <li key={r.resource}>
                <a href={BASE + '/' + r.resource} className={\`block rounded-md px-3 py-2 text-sm font-medium \${path.startsWith(BASE + '/' + r.resource) ? 'bg-[var(--wf-primary)] text-[var(--wf-primary-foreground)]' : 'hover:bg-[var(--wf-muted)]'}\`}>{r.label}</a>
              </li>
            ))}
          </ul>
          {!canWrite ? <p className="mt-4 rounded-md border border-[var(--wf-border)] bg-[var(--wf-background)] p-3 text-xs text-[var(--wf-muted-foreground)]">You have read-only access. Ask an administrator to make changes.</p> : null}
        </nav>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}

export function OverviewClient({ user, resources, stats }: { user: AdminUser; resources: AdminResource[]; stats: Record<string, Record<string, number>> }) {
  const readCount = (key: string) => Object.values(stats).reduce((n, s) => n + (Number(s[key]) || 0), 0);
  return (
    <AdminShell user={user} resources={resources} title={${tsStr(bp.admin.title || 'Admin')}}>
      <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
      <p className="mt-1 text-sm text-[var(--wf-muted-foreground)]">Live figures from your database.</p>
      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {resources.map((r) => (
          <a key={r.resource} href={BASE + '/' + r.resource} className="rounded-lg border border-[var(--wf-border)] bg-[var(--wf-background)] p-5 transition-shadow hover:shadow-sm">
            <p className="text-sm font-medium text-[var(--wf-muted-foreground)]">{r.label}</p>
            <p className="mt-1 text-3xl font-bold tracking-tight tabular-nums">{Number(stats[r.resource]?.total ?? 0)}</p>
            <p className="mt-2 text-xs font-medium text-[var(--wf-primary)]">Manage →</p>
          </a>
        ))}
      </div>
      {resources.length === 0 ? <p className="mt-6 rounded-lg border border-dashed border-[var(--wf-border)] bg-[var(--wf-background)] p-8 text-center text-sm text-[var(--wf-muted-foreground)]">No admin resources are installed for this site.</p> : null}
    </AdminShell>
  );
}

export function ResourceListClient({ user, resources, resource }: { user: AdminUser; resources: AdminResource[]; resource: AdminResource }) {
  const [items, setItems] = React.useState<Record<string, unknown>[] | null>(null);
  const [total, setTotal] = React.useState(0);
  const [page, setPage] = React.useState(1);
  const [q, setQ] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [filters, setFilters] = React.useState<Record<string, string>>({});
  const [sort, setSort] = React.useState(resource.defaultSort.field);
  const [order, setOrder] = React.useState<'asc' | 'desc'>(resource.defaultSort.order);
  const [error, setError] = React.useState<string | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const canWrite = user.role === 'admin';
  const pageSize = 10;

  const load = React.useCallback(async () => {
    setError(null);
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize), sort, order });
    if (query) params.set('q', query);
    for (const [k, v] of Object.entries(filters)) if (v) params.set('f_' + k, v);
    const r = await api<{ items: Record<string, unknown>[]; total: number; error?: { message: string } }>('/api/admin/' + resource.resource + '?' + params.toString());
    if (!r.ok) { setError(r.data?.error?.message ?? 'Could not load data'); setItems([]); return; }
    setItems(r.data.items);
    setTotal(r.data.total);
  }, [page, query, filters, sort, order, resource.resource]);

  React.useEffect(() => { void load(); }, [load]);

  async function onDelete(row: Record<string, unknown>) {
    const id = String(row.id);
    if (!window.confirm('Delete this ' + resource.labelSingular.toLowerCase() + '? This cannot be undone.')) return;
    setBusyId(id);
    const r = await api<{ error?: { message: string } }>('/api/admin/' + resource.resource + '/' + encodeURIComponent(id), { method: 'DELETE' });
    setBusyId(null);
    if (!r.ok) { setError(r.data?.error?.message ?? 'Delete failed'); return; }
    await load();
  }

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const cls = 'h-10 rounded-md border border-[var(--wf-border)] bg-[var(--wf-background)] px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wf-ring)]';

  return (
    <AdminShell user={user} resources={resources} title={${tsStr(bp.admin.title || 'Admin')}}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{resource.label}</h1>
          <p className="mt-1 text-sm text-[var(--wf-muted-foreground)]">{total} {total === 1 ? 'record' : 'records'}</p>
        </div>
        {canWrite ? (
          <a href={BASE + '/' + resource.resource + '/new'} className="inline-flex h-10 items-center rounded-md bg-[var(--wf-primary)] px-4 text-sm font-medium text-[var(--wf-primary-foreground)]">New {resource.labelSingular.toLowerCase()}</a>
        ) : null}
      </div>

      <form onSubmit={(e) => { e.preventDefault(); setPage(1); setQuery(q.trim()); }} className="mt-5 flex flex-wrap items-end gap-2">
        {resource.searchFields.length > 0 ? (
          <div className="flex flex-col gap-1">
            <label htmlFor="admin-search" className="text-xs font-medium text-[var(--wf-muted-foreground)]">Search</label>
            <input id="admin-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={\`Search \${resource.label.toLowerCase()}…\`} className={cls + ' w-56'} />
          </div>
        ) : null}
        {resource.filterFields.map((f) => (
          <div key={f.name} className="flex flex-col gap-1">
            <label htmlFor={\`admin-filter-\${f.name}\`} className="text-xs font-medium text-[var(--wf-muted-foreground)]">{f.label}</label>
            {f.options ? (
              <select id={\`admin-filter-\${f.name}\`} value={filters[f.name] ?? ''} onChange={(e) => { setPage(1); setFilters((prev) => ({ ...prev, [f.name]: e.target.value })); }} className={cls}>
                <option value="">All</option>
                {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : (
              <input id={\`admin-filter-\${f.name}\`} type={f.name.includes('date') ? 'date' : 'text'} value={filters[f.name] ?? ''} onChange={(e) => { setPage(1); setFilters((prev) => ({ ...prev, [f.name]: e.target.value })); }} className={cls} />
            )}
          </div>
        ))}
        <button type="submit" className="h-10 rounded-md border border-[var(--wf-border)] px-4 text-sm font-medium hover:bg-[var(--wf-muted)]">Apply</button>
      </form>

      {error ? <div role="alert" className="mt-4 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">{error}</div> : null}

      <div className="mt-4 overflow-x-auto rounded-lg border border-[var(--wf-border)] bg-[var(--wf-background)]">
        {items === null ? (
          <div className="p-8 text-center text-sm text-[var(--wf-muted-foreground)]" aria-busy="true">Loading…</div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium">No {resource.label.toLowerCase()} yet</p>
            <p className="mt-1 text-sm text-[var(--wf-muted-foreground)]">{query || Object.values(filters).some(Boolean) ? 'Try clearing the search or filters.' : canWrite ? 'Create the first record to get started.' : 'Nothing has been added yet.'}</p>
            {canWrite && !query ? <a href={BASE + '/' + resource.resource + '/new'} className="mt-4 inline-flex h-10 items-center rounded-md bg-[var(--wf-primary)] px-4 text-sm font-medium text-[var(--wf-primary-foreground)]">New {resource.labelSingular.toLowerCase()}</a> : null}
          </div>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[var(--wf-border)] bg-[var(--wf-muted)] text-xs uppercase tracking-wide text-[var(--wf-muted-foreground)]">
              <tr>
                {resource.columns.map((c) => {
                  const active = sort === c.name;
                  return (
                    <th key={c.name} scope="col" className="whitespace-nowrap px-4 py-3 font-medium">
                      <button type="button" className="inline-flex items-center gap-1 hover:text-[var(--wf-foreground)]" onClick={() => { if (active) setOrder(order === 'asc' ? 'desc' : 'asc'); else { setSort(c.name); setOrder('asc'); } setPage(1); }}>
                        {c.label}{active ? (order === 'asc' ? ' ↑' : ' ↓') : ''}
                      </button>
                    </th>
                  );
                })}
                <th scope="col" className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--wf-border)]">
              {items.map((row) => {
                const id = String(row.id);
                return (
                  <tr key={id} className="hover:bg-[var(--wf-muted)]/50">
                    {resource.columns.map((c) => {
                      const raw = row[c.name];
                      return (
                        <td key={c.name} className="max-w-[16rem] truncate px-4 py-3">
                          {c.type === 'badge' ? <span className="inline-flex rounded-full bg-[var(--wf-muted)] px-2 py-0.5 text-xs font-medium">{formatCell(raw, c.type)}</span> : formatCell(raw, c.type)}
                        </td>
                      );
                    })}
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <a href={BASE + '/' + resource.resource + '/' + encodeURIComponent(id)} className="text-sm font-medium text-[var(--wf-primary)] underline-offset-4 hover:underline">View</a>
                      {canWrite ? (
                        <>
                          <a href={BASE + '/' + resource.resource + '/' + encodeURIComponent(id) + '/edit'} className="ml-3 text-sm font-medium text-[var(--wf-primary)] underline-offset-4 hover:underline">Edit</a>
                          <button type="button" disabled={busyId === id} onClick={() => void onDelete(row)} className="ml-3 text-sm font-medium text-[var(--wf-destructive)] underline-offset-4 hover:underline disabled:opacity-50">Delete</button>
                        </>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {items && items.length > 0 && pages > 1 ? (
        <div className="mt-4 flex items-center justify-between text-sm">
          <p className="text-[var(--wf-muted-foreground)]">Page {page} of {pages}</p>
          <div className="flex gap-2">
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="h-9 rounded-md border border-[var(--wf-border)] px-3 disabled:opacity-40">Previous</button>
            <button type="button" disabled={page >= pages} onClick={() => setPage((p) => Math.min(pages, p + 1))} className="h-9 rounded-md border border-[var(--wf-border)] px-3 disabled:opacity-40">Next</button>
          </div>
        </div>
      ) : null}
    </AdminShell>
  );
}

export function ResourceFormClient({ user, resources, resource, item }: { user: AdminUser; resources: AdminResource[]; resource: AdminResource; item?: Record<string, unknown> | null }) {
  const editing = !!item;
  const [values, setValues] = React.useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const f of resource.fields) {
      const v = item && item[f.name] !== null && item[f.name] !== undefined ? String(item[f.name]) : '';
      init[f.name] = f.type === 'date' && v ? v.slice(0, 10) : f.type === 'datetime' && v ? v.slice(0, 16) : v;
    }
    return init;
  });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [message, setMessage] = React.useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [refOptions, setRefOptions] = React.useState<Record<string, Array<{ value: string; label: string }>>>({});
  const [refLoading, setRefLoading] = React.useState(true);
  const cls = 'h-11 w-full rounded-md border border-[var(--wf-border)] bg-[var(--wf-background)] px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wf-ring)]';
  const canWrite = user.role === 'admin';

  // Reference fields (e.g. category_id) are rendered as dropdowns populated from the referenced admin resource.
  React.useEffect(() => {
    let alive = true;
    const refs = resource.fields.filter((f) => f.reference);
    if (refs.length === 0) { setRefLoading(false); return; }
    void Promise.all(refs.map(async (f) => {
      const r = await api<{ items?: Array<Record<string, unknown>> }>('/api/admin/' + f.reference + '?page=1&pageSize=100');
      const target = resources.find((x) => x.resource === f.reference || x.alias === f.reference);
      const labelCol = target?.columns.find((c) => c.type === 'text')?.name ?? 'name';
      const opts = (r.ok ? r.data.items ?? [] : []).map((it) => ({ value: String(it.id), label: String(it[labelCol] ?? it.id) }));
      return [f.name, opts] as const;
    })).then((pairs) => { if (alive) { setRefOptions(Object.fromEntries(pairs)); setRefLoading(false); } });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resource.resource]);

  if (editing && !canWrite) {
    return (
      <AdminShell user={user} resources={resources} title={${tsStr(bp.admin.title || 'Admin')}}>
        <p className="rounded-md border border-[var(--wf-border)] bg-[var(--wf-background)] p-6 text-sm">You have read-only access and cannot edit this {resource.labelSingular.toLowerCase()}.</p>
      </AdminShell>
    );
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    for (const f of resource.fields) {
      const raw = (values[f.name] ?? '').trim();
      if (f.required && !raw) { errs[f.name] = f.label + ' is required.'; continue; }
      if (raw && f.type === 'number' && !Number.isInteger(Number(raw))) errs[f.name] = f.label + ' must be a whole number (no decimals).';
    }
    setErrors(errs);
    if (Object.keys(errs).length) { setMessage({ type: 'error', text: 'Please fix the highlighted fields.' }); return; }
    setSubmitting(true); setMessage(null);
    const body: Record<string, unknown> = {};
    for (const f of resource.fields) {
      const v = values[f.name] ?? '';
      if (v === '' && !f.required) { if (editing) body[f.name] = null; continue; }
      body[f.name] = f.type === 'number' ? Number(v) : f.type === 'boolean' ? v === 'true' || v === 'on' : v;
    }
    const url = editing ? '/api/admin/' + resource.resource + '/' + encodeURIComponent(String(item!.id)) : '/api/admin/' + resource.resource;
    const r = await api<{ error?: { message: string; details?: { fields?: Record<string, string> } } }>(url, { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(body) });
    setSubmitting(false);
    if (!r.ok) {
      setMessage({ type: 'error', text: r.data?.error?.message ?? 'Could not save. Please try again.' });
      if (r.data?.error?.details?.fields) setErrors(r.data.error.details.fields);
      return;
    }
    setMessage({ type: 'success', text: resource.labelSingular + ' saved.' });
    window.location.href = BASE + '/' + resource.resource;
  }

  return (
    <AdminShell user={user} resources={resources} title={${tsStr(bp.admin.title || 'Admin')}}>
      <a href={BASE + '/' + resource.resource} className="text-sm text-[var(--wf-muted-foreground)] underline-offset-4 hover:underline">← Back to {resource.label.toLowerCase()}</a>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">{editing ? 'Edit ' : 'New '}{resource.labelSingular.toLowerCase()}</h1>
      {message ? <div role="status" aria-live="polite" className={\`mt-4 rounded-md border px-4 py-3 text-sm \${message.type === 'success' ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-red-300 bg-red-50 text-red-900'}\`}>{message.text}</div> : null}
      <form onSubmit={onSubmit} noValidate className="mt-5 max-w-2xl rounded-lg border border-[var(--wf-border)] bg-[var(--wf-background)] p-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {resource.fields.map((f) => {
            const id = 'af-' + f.name;
            const wide = f.type === 'textarea';
            const err = errors[f.name];
            return (
              <div key={f.name} className={\`flex flex-col gap-1.5 \${wide ? 'sm:col-span-2' : ''}\`}>
                <label htmlFor={id} className="text-sm font-medium">{f.label}{f.required ? <span aria-hidden="true" className="ml-0.5 text-[var(--wf-destructive)]">*</span> : null}</label>
                {f.type === 'textarea' ? (
                  <textarea id={id} name={f.name} rows={4} value={values[f.name] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))} placeholder={f.placeholder} aria-invalid={!!err} className="w-full rounded-md border border-[var(--wf-border)] bg-[var(--wf-background)] px-3 py-2 text-sm" />
                ) : f.reference ? (
                  <select id={id} name={f.name} value={values[f.name] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))} aria-invalid={!!err} className={cls}>
                    <option value="">{refLoading ? 'Loading…' : (refOptions[f.name]?.length ? '— None —' : '— None (nothing to pick yet) —')}</option>
                    {(refOptions[f.name] ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                ) : f.type === 'select' ? (
                  <select id={id} name={f.name} value={values[f.name] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))} aria-invalid={!!err} className={cls}>
                    <option value="">Select…</option>
                    {(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                  </select>
                ) : f.type === 'boolean' ? (
                  <select id={id} name={f.name} value={values[f.name] ?? 'false'} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))} className={cls}>
                    <option value="true">Yes</option><option value="false">No</option>
                  </select>
                ) : (
                  <input id={id} name={f.name} type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : f.type === 'datetime' ? 'datetime-local' : 'text'} step={f.type === 'number' ? 1 : undefined} value={values[f.name] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))} placeholder={f.placeholder} aria-invalid={!!err} className={cls} />
                )}
                {err ? <p className="text-xs font-medium text-[var(--wf-destructive)]">{err}</p> : null}
              </div>
            );
          })}
        </div>
        <div className="mt-6 flex items-center gap-3">
          <button type="submit" disabled={submitting} aria-busy={submitting || undefined} className="inline-flex h-11 items-center rounded-md bg-[var(--wf-primary)] px-5 text-sm font-medium text-[var(--wf-primary-foreground)] hover:opacity-90 disabled:opacity-60">{submitting ? 'Saving…' : editing ? 'Save changes' : 'Create ' + resource.labelSingular.toLowerCase()}</button>
          <a href={BASE + '/' + resource.resource} className="inline-flex h-11 items-center rounded-md border border-[var(--wf-border)] px-4 text-sm font-medium">Cancel</a>
        </div>
      </form>
    </AdminShell>
  );
}

export function ResourceDetailClient({ user, resources, resource, item }: { user: AdminUser; resources: AdminResource[]; resource: AdminResource; item: Record<string, unknown> }) {
  const canWrite = user.role === 'admin';
  return (
    <AdminShell user={user} resources={resources} title={${tsStr(bp.admin.title || 'Admin')}}>
      <a href={BASE + '/' + resource.resource} className="text-sm text-[var(--wf-muted-foreground)] underline-offset-4 hover:underline">← Back to {resource.label.toLowerCase()}</a>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{resource.labelSingular} {String(item.id).slice(-8)}</h1>
        {canWrite ? <a href={BASE + '/' + resource.resource + '/' + encodeURIComponent(String(item.id)) + '/edit'} className="inline-flex h-10 items-center rounded-md bg-[var(--wf-primary)] px-4 text-sm font-medium text-[var(--wf-primary-foreground)]">Edit</a> : null}
      </div>
      <dl className="mt-5 divide-y divide-[var(--wf-border)] rounded-lg border border-[var(--wf-border)] bg-[var(--wf-background)]">
        {Object.entries(item).map(([key, value]) => (
          <div key={key} className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-3">
            <dt className="text-sm font-medium text-[var(--wf-muted-foreground)]">{key}</dt>
            <dd className="whitespace-pre-wrap break-words text-sm sm:col-span-2">{value === null || value === undefined ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value)}</dd>
          </div>
        ))}
      </dl>
    </AdminShell>
  );
}
`,
  );

  // Reset-password helper page for users resource is handled by the credentials form below.
  // Server components for each admin route
  const titleLit = tsStr(bp.admin.title || 'Admin');
  const resourcesLiteral = JSON.stringify(clientResources);
  const importAdmin = `import { AdminShell, OverviewClient, ResourceListClient, ResourceFormClient, ResourceDetailClient, type AdminResource } from '@/components/admin/admin-client';`;

  w.write(
    `${dir}/admin-guard.tsx`,
    `import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { withBase } from '@/lib/base';

export interface AdminUser { id: string; email: string; name: string; role: string; }

export async function getAdminUser(): Promise<{ user: AdminUser | null; reason: 'ok' | 'anonymous' | 'forbidden' }> {
  // Ask the Fastify API which already owns session verification.
  const apiBase = process.env.__WF_INTERNAL_API ?? 'http://127.0.0.1:' + (process.env.PORT ?? '3000');
  const cookie = (await cookies()).toString();
  try {
    const res = await fetch(apiBase + '/api/auth/me', { headers: { cookie }, cache: 'no-store' });
    const data = (await res.json().catch(() => ({}))) as { user?: AdminUser | null };
    const user = data.user ?? null;
    if (!user) return { user: null, reason: 'anonymous' };
    if (user.role !== 'admin' && user.role !== 'editor') return { user, reason: 'forbidden' };
    return { user, reason: 'ok' };
  } catch {
    return { user: null, reason: 'anonymous' };
  }
}

export async function requireAdminUser(): Promise<AdminUser> {
  const { user, reason } = await getAdminUser();
  if (reason === 'anonymous' || !user) redirect(withBase('/login?next=' + encodeURIComponent(${tsStr(base)})));
  return user;
}
`,
  );

  w.write(
    `${dir}/layout.tsx`,
    `import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getAdminUser } from './admin-guard';
import { withBase } from '@/lib/base';

export const metadata: Metadata = { title: ${titleLit} };
export const dynamic = 'force-dynamic';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user, reason } = await getAdminUser();
  if (reason === 'anonymous' || !user) redirect(withBase('/login?next=' + encodeURIComponent(${tsStr(base)})));
  if (reason === 'forbidden') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--wf-muted)] px-4">
        <div className="max-w-md rounded-lg border border-[var(--wf-border)] bg-[var(--wf-background)] p-8 text-center">
          <h1 className="text-xl font-semibold">Admin access required</h1>
          <p className="mt-2 text-sm text-[var(--wf-muted-foreground)]">Your account ({user.email}) has the role “{user.role}”. Only administrators and editors can open this dashboard.</p>
          <a href={withBase('/')} className="mt-5 inline-flex h-10 items-center rounded-md border border-[var(--wf-border)] px-4 text-sm font-medium">Back to site</a>
        </div>
      </div>
    );
  }
  return <div className="min-h-screen bg-[var(--wf-muted)] text-[var(--wf-foreground)]">{children}</div>;
}
`,
  );

  w.write(
    `${dir}/page.tsx`,
    `import { requireAdminUser } from './admin-guard';
import { OverviewClient, type AdminResource } from '@/components/admin/admin-client';
import { RESOURCES } from '../../server/resources';
import { query } from '../../server/db';

export const dynamic = 'force-dynamic';

async function loadStats(): Promise<Record<string, Record<string, number>>> {
  const out: Record<string, Record<string, number>> = {};
  for (const res of RESOURCES) {
    const entry: Record<string, number> = {};
    entry.total = Number((await query('SELECT count(*)::int AS c FROM "' + res.table + '"')).rows[0].c);
    if (res.stats) {
      for (const s of res.stats) {
        if (s.kind === 'countWhere' && s.where) {
          const keys = Object.keys(s.where);
          const wh = keys.map((k, i) => '"' + k + '" = $' + (i + 1)).join(' AND ');
          entry[s.key] = Number((await query('SELECT count(*)::int AS c FROM "' + res.table + '" WHERE ' + wh, keys.map((k) => s.where![k]))).rows[0].c);
        }
      }
    }
    out[res.resource] = entry;
  }
  return out;
}

export default async function AdminOverviewPage() {
  const user = await requireAdminUser();
  const stats = await loadStats();
  const resources = ${resourcesLiteral} as AdminResource[];
  return <OverviewClient user={user} resources={resources} stats={stats} />;
}
`,
  );

  for (const r of resources) {
    const resLit = JSON.stringify(clientResources.find((c) => c.resource === r.resource));

    // List
    w.write(
      `${dir}/${r.resource}/page.tsx`,
      `import { requireAdminUser } from '../admin-guard';
import { ResourceListClient, type AdminResource } from '@/components/admin/admin-client';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const user = await requireAdminUser();
  const resources = ${resourcesLiteral} as AdminResource[];
  const resource = ${resLit} as AdminResource;
  return <ResourceListClient user={user} resources={resources} resource={resource} />;
}
`,
    );

    // New
    w.write(
      `${dir}/${r.resource}/new/page.tsx`,
      `import { requireAdminUser } from '../../admin-guard';
import { ResourceFormClient, type AdminResource } from '@/components/admin/admin-client';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const user = await requireAdminUser();
  const resources = ${resourcesLiteral} as AdminResource[];
  const resource = ${resLit} as AdminResource;
  return <ResourceFormClient user={user} resources={resources} resource={resource} />;
}
`,
    );

    // Detail + edit (data loaded server-side)
    w.write(
      `${dir}/${r.resource}/[id]/page.tsx`,
      `import { notFound } from 'next/navigation';
import { requireAdminUser } from '../../admin-guard';
import { ResourceDetailClient, ResourceFormClient, type AdminResource } from '@/components/admin/admin-client';
import { query } from '../../../../server/db';

export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireAdminUser();
  const rows = await query('SELECT * FROM "' + ${tsStr(r.resource === 'users' ? 'site_users' : r.resource)} + '" WHERE id = $1', [id]);
  const item = rows.rows[0];
  if (!item) notFound();
  const resources = ${resourcesLiteral} as AdminResource[];
  const resource = ${resLit} as AdminResource;
  return <ResourceDetailClient user={user} resources={resources} resource={resource} item={item as Record<string, unknown>} />;
}
`,
    );

    w.write(
      `${dir}/${r.resource}/[id]/edit/page.tsx`,
      `import { notFound } from 'next/navigation';
import { requireAdminUser } from '../../../admin-guard';
import { ResourceFormClient, type AdminResource } from '@/components/admin/admin-client';
import { query } from '../../../../../server/db';

export const dynamic = 'force-dynamic';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireAdminUser();
  const rows = await query('SELECT * FROM "' + ${tsStr(r.resource === 'users' ? 'site_users' : r.resource)} + '" WHERE id = $1', [id]);
  const item = rows.rows[0];
  if (!item) notFound();
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(item)) if (k !== 'password_hash') safe[k] = v;
  const resources = ${resourcesLiteral} as AdminResource[];
  const resource = ${resLit} as AdminResource;
  return <ResourceFormClient user={user} resources={resources} resource={resource} item={safe} />;
}
`,
    );
  }

  // Ensure the resource list import of AdminShell is used in list/form/detail only via components.
  w.write(`${dir}/not-found.tsx`, `import { withBase } from '@/lib/base';\n\nexport default function NotFound() {\n  return <div className="p-10 text-center text-sm">Not found. <a href={withBase("${base}")} className="underline">Back to admin</a></div>;\n}\n`);
}

export function resolvedResourceDescriptors(plan: ResolvedPlan): Array<AdminResourceDescriptor & { visible?: boolean; listed?: boolean; alias?: string }> {
  const out: Array<AdminResourceDescriptor & { visible?: boolean; listed?: boolean; alias?: string }> = [];
  const seen = new Set<string>();
  for (const m of plan.modules) {
    const man = MODULE_BY_NAME.get(m.name);
    if (!man) continue;
    for (const r of man.adminResources) {
      if (seen.has(r.resource)) continue;
      seen.add(r.resource);
      const override = plan.adminResources.find((ar) => ar.resource === r.resource);
      out.push({ ...r, visible: override?.visible ?? true, listed: override?.listed ?? true });
    }
  }
  return out;
}
