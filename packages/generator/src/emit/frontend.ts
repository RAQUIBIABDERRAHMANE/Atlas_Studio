import type { Blueprint, ResolvedPlan } from '@webfactory/shared';
import { COMPONENT_BY_NAME } from '@webfactory/registry-components';
import { jsLiteral, tsStr, type WorkspaceWriter } from '../files.js';

const DEFAULT_COLORS: Record<string, string> = {
  primary: '#1d4ed8',
  primaryForeground: '#ffffff',
  secondary: '#e2e8f0',
  secondaryForeground: '#0f172a',
  accent: '#0ea5e9',
  accentForeground: '#ffffff',
  background: '#ffffff',
  foreground: '#0f172a',
  muted: '#f1f5f9',
  mutedForeground: '#475569',
  card: '#ffffff',
  cardForeground: '#0f172a',
  border: '#e2e8f0',
  destructive: '#dc2626',
  ring: '#1d4ed8',
};

const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());

export function colorVars(bp: Blueprint): Record<string, string> {
  const c = { ...DEFAULT_COLORS, ...(bp.design.colors as Record<string, string>) };
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(c)) out[`--wf-${kebab(k)}`] = v;
  return out;
}

/** Navigation links derived from the home page's nav-labelled sections and pages with showInNav. */
export function navLinks(bp: Blueprint): Array<{ label: string; href: string }> {
  const links: Array<{ label: string; href: string }> = [];
  const home = bp.pages.find((p) => p.path === '/');
  for (const s of home?.sections ?? []) {
    if (s.navLabel) links.push({ label: s.navLabel, href: `/#${s.id}` });
  }
  for (const p of bp.pages) {
    if (p.path !== '/' && p.showInNav) links.push({ label: p.title, href: p.path });
  }
  return links;
}

export function emitStylesAndLayout(w: WorkspaceWriter, bp: Blueprint, plan: ResolvedPlan): void {
  const vars = colorVars(bp);
  const t = bp.design.typography;
  const l = bp.design.layout;
  const radius = { none: '0', sm: '0.25rem', md: '0.5rem', lg: '0.75rem' }[l.radius] ?? '0.5rem';
  const cssVars = Object.entries(vars)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join('\n');
  w.write(
    'app/globals.css',
    `@import "tailwindcss";

:root {
${cssVars}
  --wf-heading-font: ${t.headingFont};
  --wf-body-font: ${t.bodyFont};
  --wf-max-width: ${l.maxWidth};
  --wf-radius: ${radius};
  --wf-heading-weight: ${t.headingWeight};
}

@theme {
  --font-sans: var(--wf-body-font);
  --font-heading: var(--wf-heading-font);
}

html {
  scroll-behavior: smooth;
}

@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto; }
  *, *::before, *::after { animation-duration: 0.01ms !important; transition-duration: 0.01ms !important; }
}

body {
  background-color: var(--wf-background);
  color: var(--wf-foreground);
  font-family: var(--wf-body-font);
  -webkit-font-smoothing: antialiased;
}

h1, h2, h3, h4, .font-heading {
  font-family: var(--wf-heading-font);
  font-weight: var(--wf-heading-weight);
}

:focus-visible {
  outline: 2px solid var(--wf-ring);
  outline-offset: 2px;
}
`,
  );

  const googleImport = t.googleFonts.length
    ? `@import url('https://fonts.googleapis.com/css2?${t.googleFonts.map((f) => `family=${encodeURIComponent(f).replace(/%20/g, '+')}:wght@400;500;600;700;800`).join('&')}&display=swap');\n`
    : '';
  if (googleImport) {
    // Next.js requires @import before other rules in CSS: prepend to globals.
    w.write('app/globals.css', `${googleImport}\n${w.files.get('app/globals.css')}`);
  }

  // Base-path helper: preview builds are served under /preview/<id>/<token>; production builds under /.
  w.write(
    'lib/base.ts',
    `/** Prefix an internal path with the Next.js basePath (empty in production, the preview gateway path in previews). */
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

export function withBase(path: string): string {
  if (!path) return BASE_PATH || '/';
  if (path.includes('://') || path.startsWith('//') || path.startsWith('mailto:') || path.startsWith('tel:') || path.startsWith('#') || path.startsWith('data:')) return path;
  return BASE_PATH + (path.startsWith('/') ? path : '/' + path);
}
`,
  );

  const hasAuth = bp.auth.enabled;
  const authImport = hasAuth ? `import { AuthProvider } from '@/components/auth-provider';\n` : '';
  const body = hasAuth ? `<AuthProvider>{children}</AuthProvider>` : `{children}`;

  w.write(
    'app/layout.tsx',
    `import type { Metadata } from 'next';
import './globals.css';
${authImport}
export const metadata: Metadata = {
  title: { default: ${tsStr(bp.project.name)}, template: ${tsStr(`%s — ${bp.project.name}`)} },
  description: ${tsStr(bp.project.description || bp.project.tagline || bp.project.name)},
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang=${tsStr(bp.design.locale.split('-')[0] ?? 'en')} dir=${tsStr(bp.design.direction)}>
      <body className="flex min-h-screen flex-col antialiased">
        ${body}
      </body>
    </html>
  );
}
`,
  );

  if (hasAuth) {
    w.write(
      'components/auth-provider.tsx',
      `'use client';
import * as React from 'react';
import { withBase } from '@/lib/base';

export interface AuthUser { id: string; email: string; name: string; role: string; }

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = React.createContext<AuthContextValue>({ user: null, loading: true, refresh: async () => {}, logout: async () => {} });

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = React.useState<AuthUser | null>(null);
  const [loading, setLoading] = React.useState(true);

  const refresh = React.useCallback(async () => {
    try {
      const res = await fetch(withBase('/api/auth/me'), { credentials: 'same-origin' });
      const data = await res.json().catch(() => ({}));
      setUser(data?.user ?? null);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => { void refresh(); }, [refresh]);

  const logout = React.useCallback(async () => {
    await fetch(withBase('/api/auth/logout'), { method: 'POST', credentials: 'same-origin' }).catch(() => undefined);
    setUser(null);
  }, []);

  const value = React.useMemo(() => ({ user, loading, refresh, logout }), [user, loading, refresh, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  return React.useContext(AuthContext);
}
`,
    );
  } else {
    // Navbar imports useAuth unconditionally — provide a static fallback practitioner when auth is off.
    w.write(
      'components/auth-provider.tsx',
      `'use client';
import * as React from 'react';
import { withBase } from '@/lib/base';

export interface AuthUser { id: string; email: string; name: string; role: string; }
export function AuthProvider({ children }: { children: React.ReactNode }) { return <>{children}</>; }
export function useAuth() { return { user: null as AuthUser | null, loading: false, refresh: async () => {}, logout: async () => {} }; }
`,
    );
  }
}

export function emitPages(w: WorkspaceWriter, bp: Blueprint, plan: ResolvedPlan): void {
  const links = navLinks(bp);
  const brand = bp.project.name;
  const tagline = bp.project.tagline || bp.project.description;
  const hasNavbar = plan.components.some((c) => c.name === 'Navbar');
  const hasFooter = plan.components.some((c) => c.name === 'Footer');
  const adminHref = bp.admin.enabled && bp.auth.enabled ? bp.admin.path : undefined;

  for (const page of bp.pages) {
    const dir = page.path === '/' ? 'app' : `app${page.path}`;
    const sectionJsx = page.sections
      .map((section) => {
        const comp = COMPONENT_BY_NAME.get(section.component);
        if (!comp) return '';
        const props = { ...section.props };
        if (section.variant && ['variant'].every((k) => comp.props.some((p) => p.name === k))) {
          (props as Record<string, unknown>).variant = section.variant;
        }
        const propsLiteral = JSON.stringify(props, null, 2);
        return `      <${comp.name} {...${propsLiteral}} />`;
      })
      .filter(Boolean)
      .join('\n');

    const imports = new Set<string>();
    for (const section of page.sections) imports.add(section.component);
    if (hasNavbar) imports.add('Navbar');
    if (hasFooter) imports.add('Footer');
    const importLines = [...imports]
      .filter((n) => COMPONENT_BY_NAME.has(n))
      .map((n) => `import { ${n} } from '@/components/registry/${COMPONENT_BY_NAME.get(n)!.sourcePath.replace(/\.tsx$/, '')}';`)
      .join('\n');

    const navbarJsx = hasNavbar ? `      <Navbar brand={${tsStr(brand)}} links={${JSON.stringify(links)}}${links.length ? '' : ''} />` : '';
    const footerJsx = hasFooter ? `      <Footer brand={${tsStr(brand)}} tagline={${tsStr(tagline)}} columns={${JSON.stringify(footerColumns(bp))}}${adminHref ? ` adminHref={${tsStr(adminHref)}}` : ''} />` : '';

    const body =
      page.sections.length > 0 || hasNavbar || hasFooter
        ? `<main className="flex-1">
${navbarJsx}
${sectionJsx}
${footerJsx}
    </main>`
        : `<main className="flex flex-1 items-center justify-center px-4 py-24 text-center">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">${escapeJsxText(page.title)}</h1>
          <p className="mt-3 text-[var(--wf-muted-foreground)]">This page is ready to be built out.</p>
        </div>
      </main>`;

    // /login page: when auth is enabled and the blueprint declares a /login page, render the generated login form.
    if (page.path === '/login' && bp.auth.enabled) {
      w.write(
        'app/login/page.tsx',
        `import type { Metadata } from 'next';
import { LoginForm } from '@/components/login-form';
${hasNavbar ? `import { Navbar } from '@/components/registry/navbar';` : ''}

export const metadata: Metadata = { title: 'Sign in', description: 'Sign in to your account' };

export default function LoginPage() {
  return (
    <>
${hasNavbar ? `      <Navbar brand={${tsStr(brand)}} links={${JSON.stringify(links)}} />` : ''}
      <main className="flex flex-1 items-center justify-center px-4 py-16">
        <div className="w-full max-w-md">
          <LoginForm siteName={${tsStr(brand)}} adminPath={${tsStr(bp.admin.path)}} />
        </div>
      </main>
    </>
  );
}
`,
      );
      continue;
    }

    w.write(
      `${dir}/page.tsx`,
      `import type { Metadata } from 'next';
${importLines}

export const metadata: Metadata = {
  title: ${tsStr(page.title)},
  description: ${tsStr(page.description || bp.project.description || bp.project.tagline || bp.project.name)},
};

export default function Page() {
  return (
    ${body}
  );
}
`,
    );
  }

  const hasDeclaredLogin = bp.pages.some((p) => p.path === '/login');
  if (bp.auth.enabled && !hasDeclaredLogin) {
    // The admin dashboard and navbar link to /login — always generate it when auth is enabled.
    w.write(
      'app/login/page.tsx',
      `import type { Metadata } from 'next';
import { LoginForm } from '@/components/login-form';
${hasNavbar ? `import { Navbar } from '@/components/registry/navbar';` : ''}

export const metadata: Metadata = { title: 'Sign in', description: 'Sign in to your account' };

export default function LoginPage() {
  return (
    <>
${hasNavbar ? `      <Navbar brand={${tsStr(brand)}} links={${JSON.stringify(links)}} />` : ''}
      <main className="flex flex-1 items-center justify-center px-4 py-16">
        <div className="w-full max-w-md">
          <LoginForm siteName={${tsStr(brand)}} adminPath={${tsStr(bp.admin.path)}} />
        </div>
      </main>
    </>
  );
}
`,
    );
  }

  if (bp.auth.enabled) {
    w.write(
      'components/login-form.tsx',
      `'use client';
import * as React from 'react';
import { useAuth } from '@/components/auth-provider';
import { withBase } from '@/lib/base';

export function LoginForm({ siteName, adminPath }: { siteName: string; adminPath: string }) {
  const { user, loading, refresh } = useAuth();
  const [mode, setMode] = React.useState<'login' | 'register'>('login');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const body = Object.fromEntries(fd.entries());
    setSubmitting(true); setError(null); setFieldErrors({});
    try {
      const res = await fetch(withBase(mode === 'login' ? '/api/auth/login' : '/api/auth/register'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error?.message ?? 'Something went wrong. Please try again.');
        if (data?.error?.details?.fields) setFieldErrors(data.error.details.fields);
        return;
      }
      await refresh();
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  const cls = 'h-11 w-full rounded-md border border-[var(--wf-border)] bg-[var(--wf-background)] px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wf-ring)]';

  if (!loading && user) {
    return (
      <div className="rounded-lg border border-[var(--wf-border)] bg-[var(--wf-card)] p-6 text-center">
        <h1 className="text-xl font-semibold">You are signed in</h1>
        <p className="mt-1 text-sm text-[var(--wf-muted-foreground)]">{user.email}</p>
        <a href={withBase(adminPath)} className="mt-5 inline-flex h-11 items-center rounded-md bg-[var(--wf-primary)] px-5 text-sm font-medium text-[var(--wf-primary-foreground)]">Open admin dashboard</a>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-[var(--wf-border)] bg-[var(--wf-card)] p-6 sm:p-8">
      <h1 className="text-2xl font-semibold tracking-tight">{mode === 'login' ? 'Sign in' : 'Create an account'}</h1>
      <p className="mt-1 text-sm text-[var(--wf-muted-foreground)]">{siteName}</p>
      {error ? <div role="alert" className="mt-4 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">{error}</div> : null}
      <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-4" noValidate>
        {mode === 'register' ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="lf-name" className="text-sm font-medium">Name</label>
            <input id="lf-name" name="name" autoComplete="name" className={cls} />
          </div>
        ) : null}
        <div className="flex flex-col gap-1.5">
          <label htmlFor="lf-email" className="text-sm font-medium">Email</label>
          <input id="lf-email" name="email" type="email" required autoComplete="email" className={cls} aria-invalid={!!fieldErrors.email} />
          {fieldErrors.email ? <p className="text-xs font-medium text-[var(--wf-destructive)]">{fieldErrors.email}</p> : null}
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="lf-password" className="text-sm font-medium">Password</label>
          <input id="lf-password" name="password" type="password" required autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'register' ? 8 : undefined} className={cls} aria-invalid={!!fieldErrors.password} />
          {fieldErrors.password ? <p className="text-xs font-medium text-[var(--wf-destructive)]">{fieldErrors.password}</p> : null}
        </div>
        <button type="submit" disabled={submitting} aria-busy={submitting || undefined} className="inline-flex h-11 items-center justify-center rounded-md bg-[var(--wf-primary)] px-4 text-sm font-medium text-[var(--wf-primary-foreground)] hover:opacity-90 disabled:opacity-60">
          {submitting ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
        </button>
      </form>
      <button type="button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(null); }} className="mt-4 text-sm text-[var(--wf-muted-foreground)] underline-offset-4 hover:underline">
        {mode === 'login' ? 'Need an account? Create one' : 'Already have an account? Sign in'}
      </button>
    </div>
  );
}
`,
    );
  }
}

function footerColumns(bp: Blueprint): Array<{ title: string; links: Array<{ label: string; href: string }> }> {
  const links = navLinks(bp);
  const cols: Array<{ title: string; links: Array<{ label: string; href: string }> }> = [];
  if (links.length) cols.push({ title: 'Explore', links });
  if (bp.auth.enabled) cols.push({ title: 'Account', links: [{ label: 'Sign in', href: '/login' }, { label: 'Admin', href: bp.admin.path }] });
  return cols;
}

function escapeJsxText(s: string): string {
  return s.replace(/[{}<>]/g, '');
}
