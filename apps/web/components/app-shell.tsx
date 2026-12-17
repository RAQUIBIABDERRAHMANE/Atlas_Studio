'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity, Boxes, Building2, Blocks, Database, Globe, LayoutDashboard, ListTree, LogOut, Menu, Network, Settings2, Store, Users, X, Layers3, Radio,
} from 'lucide-react';
import { useAuth } from '@/lib/client';
import { cx } from './ui';

const NAV: Array<{ href: string; label: string; icon: React.ComponentType<{ className?: string }>; section: string }> = [
  { href: '/', label: 'Overview', icon: LayoutDashboard, section: 'Platform' },
  { href: '/websites', label: 'Websites', icon: Building2, section: 'Platform' },
  { href: '/operations', label: 'Activity', icon: Activity, section: 'Platform' },
  { href: '/templates', label: 'Templates', icon: Store, section: 'Build' },
  { href: '/registries/components', label: 'Components', icon: Blocks, section: 'Build' },
  { href: '/registries/modules', label: 'Backend modules', icon: Boxes, section: 'Build' },
  { href: '/registries/schemas', label: 'Database schemas', icon: Database, section: 'Build' },
  { href: '/ports', label: 'Ports', icon: Network, section: 'Infrastructure' },
  { href: '/routes', label: 'Cloudflare routes', icon: Globe, section: 'Infrastructure' },
  { href: '/users', label: 'Users & access', icon: Users, section: 'Administration' },
  { href: '/settings', label: 'Settings', icon: Settings2, section: 'Administration' },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = React.useState(false);

  React.useEffect(() => {
    if (!loading && !user) router.replace(`/login?next=${encodeURIComponent(pathname || '/')}`);
  }, [loading, user, router, pathname]);

  React.useEffect(() => { setMobileOpen(false); }, [pathname]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-[var(--ink-3)]" aria-busy="true">
        {loading ? 'Checking session…' : 'Redirecting to sign in…'}
      </div>
    );
  }

  const sections = [...new Set(NAV.map((n) => n.section))];
  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(href + '/'));

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center gap-2.5 px-4">
        <div className="flex h-7 w-7 items-center justify-center rounded-md bg-[var(--ink)] text-[13px] font-bold text-white" aria-hidden="true">W</div>
        <div className="leading-tight">
          <p className="text-[13px] font-semibold">OpenBot WebFactory</p>
          <p className="text-[11px] text-[var(--ink-3)]">Control plane</p>
        </div>
      </div>
      <nav aria-label="Primary" className="scroll-thin flex-1 overflow-y-auto px-2 pb-4">
        {sections.map((section) => (
          <div key={section} className="mt-4 first:mt-2">
            <p className="px-3 pb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-3)]">{section}</p>
            <ul className="flex flex-col gap-0.5">
              {NAV.filter((n) => n.section === section).map((item) => {
                const Icon = item.icon;
                const active = isActive(item.href);
                return (
                  <li key={item.href}>
                    <Link href={item.href} aria-current={active ? 'page' : undefined} className={cx('flex h-8 items-center gap-2.5 rounded-md px-3 text-[13px] font-medium transition-colors', active ? 'bg-[var(--ink)] text-white' : 'text-[var(--ink-2)] hover:bg-[#ecebe6] hover:text-[var(--ink)]')}>
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="border-t border-[var(--line)] p-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#e9e8e2] text-[12px] font-semibold" aria-hidden="true">{(user.name || user.email).slice(0, 1).toUpperCase()}</div>
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-[12.5px] font-medium">{user.name || user.email}</p>
            <p className="truncate text-[11px] text-[var(--ink-3)]">{user.role.replace(/_/g, ' ')}</p>
          </div>
          <button type="button" onClick={() => void logout()} className="btn btn-ghost btn-sm !px-2" aria-label="Sign out" title="Sign out"><LogOut className="h-4 w-4" /></button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-60 shrink-0 border-r border-[var(--line)] bg-[var(--surface)] lg:block">
        <div className="sticky top-0 h-screen">{sidebar}</div>
      </aside>
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/35" onClick={() => setMobileOpen(false)} aria-hidden="true" />
          <aside className="absolute inset-y-0 left-0 w-64 border-r border-[var(--line)] bg-[var(--surface)] shadow-xl">
            <button type="button" className="btn btn-ghost btn-sm absolute right-2 top-3" onClick={() => setMobileOpen(false)} aria-label="Close navigation"><X className="h-4 w-4" /></button>
            {sidebar}
          </aside>
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-[var(--line)] bg-[var(--bg)]/95 px-4 backdrop-blur lg:hidden">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><Menu className="h-4 w-4" /></button>
          <span className="text-[13px] font-semibold">OpenBot WebFactory</span>
        </header>
        <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}

export function PageHeader({ title, description, actions, meta }: { title: string; description?: string; actions?: React.ReactNode; meta?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[22px] font-semibold leading-tight tracking-[-0.02em]">{title}</h1>
        {description ? <p className="mt-1 max-w-2xl text-[13.5px] text-[var(--ink-2)]">{description}</p> : null}
        {meta ? <div className="mt-2 flex flex-wrap items-center gap-2">{meta}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export { Layers3, ListTree, Radio };
