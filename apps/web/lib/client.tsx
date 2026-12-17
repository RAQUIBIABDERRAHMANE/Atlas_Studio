'use client';

import * as React from 'react';

export interface ApiErrorPayload { code?: string; message?: string; details?: unknown }

export async function api<T = unknown>(path: string, init?: RequestInit & { json?: unknown }): Promise<{ ok: boolean; status: number; data: T }> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(path, {
    credentials: 'include',
    cache: 'no-store',
    ...rest,
    headers: { ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  let data: unknown = null;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { ok: res.ok, status: res.status, data: data as T };
}

export interface ApiUser { id: string; email: string; name: string; role: string }

interface AuthState {
  user: ApiUser | null;
  loading: boolean;
  refresh: () => Promise<ApiUser | null>;
  logout: () => Promise<void>;
}

const AuthCtx = React.createContext<AuthState>({ user: null, loading: true, refresh: async () => null, logout: async () => {} });

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = React.useState<ApiUser | null>(null);
  const [loading, setLoading] = React.useState(true);

  const refresh = React.useCallback(async () => {
    const r = await api<{ user: ApiUser | null }>('/api/auth/me').catch(() => ({ ok: false, data: { user: null } } as { ok: boolean; data: { user: ApiUser | null } }));
    const u = r.data?.user ?? null;
    setUser(u);
    setLoading(false);
    return u;
  }, []);

  React.useEffect(() => { void refresh(); }, [refresh]);

  const logout = React.useCallback(async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    setUser(null);
    window.location.href = '/login';
  }, []);

  const value = React.useMemo(() => ({ user, loading, refresh, logout }), [user, loading, refresh, logout]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth(): AuthState {
  return React.useContext(AuthCtx);
}

/** Poll an operation until terminal state, calling onUpdate with each poll. */
export async function pollOperation(operationId: string, onUpdate: (op: OperationView) => void, opts: { intervalMs?: number; signal?: AbortSignal } = {}): Promise<OperationView | null> {
  const interval = opts.intervalMs ?? 1200;
  let last = '';
  for (;;) {
    if (opts.signal?.aborted) return null;
    const r = await api<{ operation: OperationRaw; events: Array<Record<string, unknown>> }>(`/api/operations/${operationId}`);
    if (!r.ok) { await sleep(interval); continue; }
    const op = toView(r.data.operation);
    if (op.state !== last) { last = op.state + op.stage + op.progress; onUpdate(op); }
    if (['succeeded', 'failed', 'awaiting_approval', 'cancelled'].includes(op.state)) return op;
    await sleep(interval);
  }
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface OperationRaw {
  id: string; kind: string; websiteId: string | null; deploymentId: string | null; status: string; stage: string; progress: number;
  message: string; result: unknown; error: { code: string; message: string } | null; approvalRequired: boolean; createdAt: string; finishedAt: string | null; startedAt?: string | null;
}
export interface OperationView {
  id: string; kind: string; websiteId: string | null; state: string; stage: string; progress: number; message: string;
  result: unknown; error: { code: string; message: string } | null; createdAt: string; finishedAt: string | null; approvalRequired: boolean;
}
export function toView(o: OperationRaw): OperationView {
  return { id: o.id, kind: o.kind, websiteId: o.websiteId, state: o.status, stage: o.stage, progress: o.progress, message: o.message, result: o.result, error: o.error, createdAt: o.createdAt, finishedAt: o.finishedAt, approvalRequired: o.approvalRequired };
}
