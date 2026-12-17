'use client';

import * as React from 'react';
import { AlertCircle, CheckCircle2, CircleDot, Clock3, Loader2, TriangleAlert } from 'lucide-react';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/** Status badge: text + dot, never color alone. */
export type Tone = 'neutral' | 'ok' | 'warn' | 'err' | 'info' | 'accent';
const toneClass: Record<Tone, string> = {
  neutral: 'bg-[#efeee9] text-[#45443f]',
  ok: 'bg-[var(--ok-soft)] text-[var(--ok)]',
  warn: 'bg-[var(--warn-soft)] text-[var(--warn)]',
  err: 'bg-[var(--err-soft)] text-[var(--err)]',
  info: 'bg-[var(--info-soft)] text-[var(--info)]',
  accent: 'bg-[var(--accent-soft)] text-[var(--accent)]',
};
export function Badge({ tone = 'neutral', children, dot = true, className }: { tone?: Tone; children: React.ReactNode; dot?: boolean; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium leading-5 whitespace-nowrap', toneClass[tone], className)}>
      {dot ? <span className="h-1.5 w-1.5 rounded-full bg-current opacity-80" aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

const STATUS_TONE: Record<string, Tone> = {
  draft: 'neutral', blueprint_validated: 'info', generating: 'accent', preview_building: 'accent', preview_ready: 'info',
  build_validated: 'info', deploying: 'accent', healthy: 'ok', published: 'ok', stopped: 'neutral', failed: 'err', archived: 'neutral', deleted: 'neutral',
  queued: 'neutral', running: 'accent', succeeded: 'ok', cancelled: 'neutral', awaiting_approval: 'warn',
  active: 'ok', pending_approval: 'warn', provisioning: 'accent', approved: 'info', unpublishing: 'warn', inactive: 'neutral',
  building: 'accent', starting: 'accent', ready: 'ok', expired: 'neutral', unhealthy: 'err', pending: 'neutral',
  ok: 'ok', degraded: 'warn',
};
export function statusTone(status: string): Tone {
  return STATUS_TONE[status] ?? 'neutral';
}
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <Badge tone={statusTone(status)}>{label ?? status.replace(/_/g, ' ')}</Badge>;
}

export function StatusDot({ status }: { status: string }) {
  const tone = statusTone(status);
  const cls = tone === 'ok' ? 'text-[var(--ok)]' : tone === 'err' ? 'text-[var(--err)]' : tone === 'warn' ? 'text-[var(--warn)]' : tone === 'accent' ? 'text-[var(--accent)]' : 'text-[var(--ink-3)]';
  const Icon = status === 'succeeded' || status === 'healthy' || status === 'active' || status === 'ready' ? CheckCircle2 : status === 'failed' || status === 'unhealthy' ? AlertCircle : status === 'awaiting_approval' ? Clock3 : status === 'running' || status === 'deploying' === false && status === 'building' ? Loader2 : CircleDot;
  return <Icon className={cx('h-4 w-4 shrink-0', cls, status === 'running' || status === 'building' || status === 'generating' || status === 'deploying' ? 'animate-spin' : '')} aria-hidden="true" />;
}

export function Banner({ tone = 'info', title, children, action }: { tone?: Tone; title?: string; children?: React.ReactNode; action?: React.ReactNode }) {
  const cls = tone === 'err' ? 'border-[#f0c9c9] bg-[var(--err-soft)] text-[var(--err)]' : tone === 'ok' ? 'border-[#bfe3c9] bg-[var(--ok-soft)] text-[var(--ok)]' : tone === 'warn' ? 'border-[#f2d9a6] bg-[var(--warn-soft)] text-[var(--warn)]' : 'border-[#cfd9f5] bg-[var(--info-soft)] text-[var(--info)]';
  const Icon = tone === 'err' ? AlertCircle : tone === 'ok' ? CheckCircle2 : tone === 'warn' ? TriangleAlert : CircleDot;
  return (
    <div role={tone === 'err' ? 'alert' : 'status'} className={cx('flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-[13px]', cls)}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        {title ? <p className="font-medium">{title}</p> : null}
        {children ? <div className={title ? 'mt-0.5 opacity-90' : ''}>{children}</div> : null}
      </div>
      {action}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx('h-4 w-4 animate-spin', className)} aria-hidden="true" />;
}

export function EmptyState({ icon, title, children, action }: { icon?: React.ReactNode; title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[var(--line-strong)] px-6 py-12 text-center">
      {icon ? <div className="mb-3 text-[var(--ink-3)]">{icon}</div> : null}
      <p className="text-sm font-medium">{title}</p>
      {children ? <div className="mt-1 max-w-sm text-[13px] text-[var(--ink-3)]">{children}</div> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ProgressBar({ value, state }: { value: number; state?: string }) {
  const cls = state === 'succeeded' ? 'success' : state === 'failed' ? 'failed' : state === 'awaiting_approval' ? 'waiting' : '';
  return (
    <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)}>
      <div className={cx('progress-bar', cls)} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '—';
  const then = new Date(iso).getTime();
  const diff = Date.now() - then;
  const s = Math.round(diff / 1000);
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return `${d}d ago`;
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Accessible copy button — shows one transient state. */
export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <button type="button" className="btn btn-ghost btn-sm" onClick={async () => { try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* ignore */ } }}>
      {copied ? 'Copied' : label}
    </button>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean }) {
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/35 p-4 pt-[8vh]" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={title} className={cx('card w-full shadow-xl', wide ? 'max-w-2xl' : 'max-w-md')}>
        <div className="flex items-center justify-between border-b border-[var(--line)] px-5 py-3.5">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          <button type="button" onClick={onClose} className="btn btn-ghost btn-sm" aria-label="Close dialog">Close</button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, hint, error, children, htmlFor }: { label: string; hint?: string; error?: string; children: React.ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-[12px] font-medium text-[var(--ink-2)]">{label}</label>
      {children}
      {error ? <p className="text-[12px] font-medium text-[var(--err)]">{error}</p> : hint ? <p className="text-[12px] text-[var(--ink-3)]">{hint}</p> : null}
    </div>
  );
}
