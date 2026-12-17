'use client';

import * as React from 'react';
import { KeyRound, Plus, ShieldCheck, UserPlus, Users } from 'lucide-react';
import { api, useAuth } from '@/lib/client';
import { Badge, Banner, CopyButton, Modal, Spinner, StatusBadge, fmtTime } from '@/components/ui';

interface UserRow { id: string; email: string; name: string; role: string; status: string; createdAt: string; lastLoginAt: string | null }
interface TokenRow { id: string; name: string; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }

const ROLES = ['platform_owner', 'platform_admin', 'developer', 'website_owner', 'website_admin', 'viewer'] as const;
const ROLE_HELP: Record<string, string> = {
  platform_owner: 'Full platform control including settings and users.',
  platform_admin: 'All platform and website permissions.',
  developer: 'Create and manage websites; no user or port administration.',
  website_owner: 'Own and manage websites they are a member of.',
  website_admin: 'Operate websites they are a member of; cannot delete or publish.',
  viewer: 'Read-only access to websites they are a member of.',
};

export default function UsersPage() {
  const { user: me } = useAuth();
  const [users, setUsers] = React.useState<UserRow[] | null>(null);
  const [tokens, setTokens] = React.useState<TokenRow[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [modal, setModal] = React.useState<'new-user' | 'new-token' | null>(null);
  const [form, setForm] = React.useState({ email: '', name: '', password: '', role: 'viewer' });
  const [tokenName, setTokenName] = React.useState('');
  const [issued, setIssued] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(async () => {
    const r = await api<{ items?: UserRow[]; error?: { message?: string } }>('/api/users');
    if (!r.ok) { setError(r.data?.error?.message ?? 'Could not load users'); setUsers([]); return; }
    setError(null); setUsers(r.data.items ?? []);
    const t = await api<{ items?: TokenRow[] }>('/api/auth/tokens');
    if (t.ok) setTokens(t.data.items ?? []);
  }, []);
  React.useEffect(() => { void load(); }, [load]);

  async function createUser(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    const r = await api<{ error?: { message?: string } }>('/api/users', { method: 'POST', json: form });
    setBusy(false);
    if (!r.ok) { setError(r.data?.error?.message ?? 'Could not create user'); return; }
    setModal(null); setForm({ email: '', name: '', password: '', role: 'viewer' }); await load();
  }
  async function setRole(id: string, role: string) {
    const r = await api<{ error?: { message?: string } }>(`/api/users/${id}`, { method: 'PATCH', json: { role } });
    if (!r.ok) setError(r.data?.error?.message ?? 'Could not update role'); else await load();
  }
  async function createToken(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    const r = await api<{ token?: string; error?: { message?: string } }>('/api/auth/tokens', { method: 'POST', json: { name: tokenName } });
    setBusy(false);
    if (!r.ok || !r.data.token) { setError(r.data?.error?.message ?? 'Could not create token'); return; }
    setIssued(r.data.token); setTokenName(''); await load();
  }
  async function revokeToken(id: string) {
    await api(`/api/auth/tokens/${id}`, { method: 'DELETE' });
    await load();
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Users & access</h1>
          <p className="mt-1 max-w-2xl text-[13.5px] text-[var(--ink-2)]">Platform accounts, roles and API tokens for Atlas / OpenBot. Permissions are enforced server-side on every API route and MCP tool, and site-scoped through website memberships.</p>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => { setError(null); setModal('new-user'); }}><UserPlus className="h-4 w-4" /> Add user</button>
      </div>
      {error ? <Banner tone="err">{error}</Banner> : null}

      <section className="card overflow-hidden">
        <header className="flex items-center gap-2 border-b border-[var(--line)] px-4 py-3"><Users className="h-4 w-4 text-[var(--ink-3)]" /><h2 className="text-[14px] font-semibold">Platform & website accounts</h2></header>
        {users === null ? <div className="flex items-center gap-2 px-4 py-8 text-sm text-[var(--ink-3)]"><Spinner /> Loading users…</div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[var(--line)] bg-[var(--surface-2)] text-[11.5px] uppercase tracking-[0.05em] text-[var(--ink-3)]">
                <tr><th scope="col" className="px-4 py-2.5 font-medium">User</th><th scope="col" className="px-4 py-2.5 font-medium">Role</th><th scope="col" className="px-4 py-2.5 font-medium">Status</th><th scope="col" className="px-4 py-2.5 font-medium">Last sign-in</th></tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-2.5"><p className="font-medium">{u.name || '—'}{u.id === me?.id ? <span className="ml-1.5 text-[11.5px] font-normal text-[var(--ink-3)]">(you)</span> : null}</p><p className="text-[12px] text-[var(--ink-3)]">{u.email}</p></td>
                    <td className="px-4 py-2.5">
                      <select aria-label={`Role for ${u.email}`} className="field !h-8 !w-44 !text-[12.5px]" value={u.role} onChange={(e) => void setRole(u.id, e.target.value)}>
                        {ROLES.map((r) => <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>)}
                      </select>
                      <p className="mt-1 hidden max-w-xs text-[11.5px] text-[var(--ink-3)] lg:block">{ROLE_HELP[u.role]}</p>
                    </td>
                    <td className="px-4 py-2.5"><StatusBadge status={u.status === 'active' ? 'active' : 'inactive'} label={u.status} /></td>
                    <td className="px-4 py-2.5 text-[12px] text-[var(--ink-3)]">{u.lastLoginAt ? fmtTime(u.lastLoginAt) : 'Never'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card overflow-hidden">
        <header className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
          <div className="flex items-center gap-2"><KeyRound className="h-4 w-4 text-[var(--ink-3)]" /><h2 className="text-[14px] font-semibold">Your API tokens</h2></div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setIssued(null); setError(null); setModal('new-token'); }}><Plus className="h-3.5 w-3.5" /> New token</button>
        </header>
        <div className="px-4 py-3 text-[12.5px] text-[var(--ink-3)]">
          Use a token with the MCP server: <span className="mono">MCP_TOKEN=wf_… npm run mcp</span> (stdio) or as <span className="mono">Authorization: Bearer wf_…</span> for <span className="mono">npm run mcp:http</span>. A token acts as the user who created it, with the same role and memberships.
        </div>
        {tokens.length === 0 ? <p className="border-t border-[var(--line)] px-4 py-5 text-[13px] text-[var(--ink-3)]">No tokens yet.</p> : (
          <ul className="divide-y divide-[var(--line)] border-t border-[var(--line)] text-[13px]">
            {tokens.map((t) => (
              <li key={t.id} className="flex items-center gap-3 px-4 py-2.5">
                <span className="font-medium">{t.name}</span>
                {t.revokedAt ? <Badge tone="neutral">revoked</Badge> : <Badge tone="ok">active</Badge>}
                <span className="text-[12px] text-[var(--ink-3)]">created {fmtTime(t.createdAt)}{t.lastUsedAt ? ` · last used ${fmtTime(t.lastUsedAt)}` : ''}</span>
                {!t.revokedAt ? <button type="button" className="btn btn-danger btn-sm ml-auto" onClick={() => void revokeToken(t.id)}>Revoke</button> : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card p-4">
        <div className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-[var(--ink-3)]" /><h2 className="text-[14px] font-semibold">Role model</h2></div>
        <dl className="mt-3 grid grid-cols-1 gap-3 text-[13px] sm:grid-cols-2">
          {ROLES.map((r) => <div key={r} className="rounded-md bg-[var(--surface-2)] px-3 py-2"><dt className="font-medium capitalize">{r.replace(/_/g, ' ')}</dt><dd className="mt-0.5 text-[12.5px] text-[var(--ink-2)]">{ROLE_HELP[r]}</dd></div>)}
        </dl>
      </section>

      <Modal open={modal === 'new-user'} onClose={() => setModal(null)} title="Add user">
        <form onSubmit={createUser} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5"><label htmlFor="nu-email" className="text-[12px] font-medium text-[var(--ink-2)]">Email</label><input id="nu-email" type="email" required className="field" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
          <div className="flex flex-col gap-1.5"><label htmlFor="nu-name" className="text-[12px] font-medium text-[var(--ink-2)]">Name</label><input id="nu-name" className="field" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div className="flex flex-col gap-1.5"><label htmlFor="nu-pass" className="text-[12px] font-medium text-[var(--ink-2)]">Initial password <span className="font-normal text-[var(--ink-3)]">(min 8 characters)</span></label><input id="nu-pass" type="password" required minLength={8} className="field" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
          <div className="flex flex-col gap-1.5"><label htmlFor="nu-role" className="text-[12px] font-medium text-[var(--ink-2)]">Role</label><select id="nu-role" className="field" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{ROLES.map((r) => <option key={r} value={r}>{r.replace(/_/g, ' ')}</option>)}</select><p className="text-[12px] text-[var(--ink-3)]">{ROLE_HELP[form.role]}</p></div>
          <div className="flex justify-end gap-2"><button type="button" className="btn btn-secondary" onClick={() => setModal(null)}>Cancel</button><button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create user'}</button></div>
        </form>
      </Modal>

      <Modal open={modal === 'new-token'} onClose={() => { setModal(null); setIssued(null); }} title="New API token">
        {issued ? (
          <div className="flex flex-col gap-4">
            <Banner tone="ok" title="Token created">Copy it now — it will not be shown again.</Banner>
            <pre className="overflow-auto rounded-md bg-[#1a1a18] p-3 text-[12px] text-[#e8e6df]">{issued}</pre>
            <div className="flex justify-end gap-2"><CopyButton text={issued} label="Copy token" /><button type="button" className="btn btn-primary" onClick={() => { setModal(null); setIssued(null); }}>Done</button></div>
          </div>
        ) : (
          <form onSubmit={createToken} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5"><label htmlFor="nt-name" className="text-[12px] font-medium text-[var(--ink-2)]">Token name</label><input id="nt-name" required maxLength={60} placeholder="Atlas on openbot-server" className="field" value={tokenName} onChange={(e) => setTokenName(e.target.value)} /></div>
            <div className="flex justify-end gap-2"><button type="button" className="btn btn-secondary" onClick={() => setModal(null)}>Cancel</button><button type="submit" className="btn btn-primary" disabled={busy || !tokenName.trim()}>{busy ? 'Creating…' : 'Create token'}</button></div>
          </form>
        )}
      </Modal>
    </div>
  );
}
