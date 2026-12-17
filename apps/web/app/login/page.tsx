'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AuthProvider, api, useAuth } from '@/lib/client';
import { Banner } from '@/components/ui';

function LoginInner() {
  const { user, loading, refresh } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get('next') || '/';
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => { if (!loading && user) router.replace(next); }, [loading, user, router, next]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true); setError(null);
    const r = await api<{ user?: unknown; error?: { message?: string } }>('/api/auth/login', { method: 'POST', json: { email, password } });
    if (!r.ok) { setError(r.data?.error?.message ?? 'Sign in failed'); setSubmitting(false); return; }
    await refresh();
    router.replace(next);
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-[var(--ink)] text-[14px] font-bold text-white" aria-hidden="true">W</div>
          <div className="leading-tight">
            <p className="text-[15px] font-semibold">OpenBot WebFactory</p>
            <p className="text-[12px] text-[var(--ink-3)]">Website creation & deployment control plane</p>
          </div>
        </div>
        <div className="card p-6">
          <h1 className="text-[18px] font-semibold">Sign in</h1>
          <p className="mt-1 text-[13px] text-[var(--ink-3)]">Use your platform account to manage websites.</p>
          {error ? <div className="mt-4"><Banner tone="err">{error}</Banner></div> : null}
          <form onSubmit={onSubmit} className="mt-5 flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="email" className="text-[12px] font-medium text-[var(--ink-2)]">Email</label>
              <input id="email" name="email" type="email" autoComplete="email" required className="field" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="password" className="text-[12px] font-medium text-[var(--ink-2)]">Password</label>
              <input id="password" name="password" type="password" autoComplete="current-password" required className="field" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <button type="submit" disabled={submitting} className="btn btn-primary mt-1 w-full" aria-busy={submitting || undefined}>{submitting ? 'Signing in…' : 'Sign in'}</button>
          </form>
        </div>
        <p className="mt-4 text-center text-[12px] text-[var(--ink-3)]">Platform accounts are provisioned by the Platform Owner or via the seed script.</p>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <AuthProvider>
      <React.Suspense fallback={<div className="flex min-h-screen items-center justify-center text-sm text-[var(--ink-3)]">Loading…</div>}>
        <LoginInner />
      </React.Suspense>
    </AuthProvider>
  );
}
