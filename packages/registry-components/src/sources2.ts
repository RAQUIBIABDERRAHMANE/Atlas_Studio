/** Navigation, marketing and presentational business component sources. */
export const COMPONENT_SOURCES_2: Record<string, string> = {
  'navbar.tsx': `'use client';
import * as React from 'react';
import { Menu, X } from 'lucide-react';
import { withBase } from '@/lib/base';
import { useAuth } from '@/components/auth-provider';

export interface NavbarProps {
  brand: string;
  links: Array<{ label: string; href: string }>;
  ctaLabel?: string;
  ctaHref?: string;
  authLinks?: boolean;
}

export function Navbar({ brand, links, ctaLabel, ctaHref, authLinks = true }: NavbarProps) {
  const [open, setOpen] = React.useState(false);
  const { user, loading } = useAuth();
  const toggleRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); toggleRef.current?.focus(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <header className="sticky top-0 z-40 border-b border-[var(--wf-border)] bg-[var(--wf-background)]/90 backdrop-blur">
      <nav aria-label="Main" className="mx-auto flex h-16 w-full items-center justify-between px-4 sm:px-6 lg:px-8" style={{ maxWidth: 'var(--wf-max-width, 72rem)' }}>
        <a href={withBase("/")} className="text-lg font-bold tracking-tight">{brand}</a>
        <ul className="hidden items-center gap-6 md:flex">
          {links.map((l) => (
            <li key={l.href}>
              <a href={withBase(l.href)} className="text-sm font-medium text-[var(--wf-muted-foreground)] transition-colors hover:text-[var(--wf-foreground)]">{l.label}</a>
            </li>
          ))}
        </ul>
        <div className="hidden items-center gap-3 md:flex">
          {authLinks && !loading ? (
            user ? (
              <a href={withBase("/admin")} className="text-sm font-medium underline-offset-4 hover:underline">{user.name || user.email}</a>
            ) : (
              <a href={withBase("/login")} className="text-sm font-medium underline-offset-4 hover:underline">Sign in</a>
            )
          ) : null}
          {ctaLabel && ctaHref ? (
            <a href={withBase(ctaHref)} className="inline-flex h-10 items-center rounded-md bg-[var(--wf-primary)] px-4 text-sm font-medium text-[var(--wf-primary-foreground)] transition-opacity hover:opacity-90">{ctaLabel}</a>
          ) : null}
        </div>
        <button ref={toggleRef} type="button" className="inline-flex h-11 w-11 items-center justify-center rounded-md md:hidden" aria-expanded={open} aria-controls="mobile-menu" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen((v) => !v)}>
          {open ? <X aria-hidden="true" className="h-5 w-5" /> : <Menu aria-hidden="true" className="h-5 w-5" />}
        </button>
      </nav>
      {open ? (
        <div id="mobile-menu" className="border-t border-[var(--wf-border)] bg-[var(--wf-background)] px-4 py-4 md:hidden">
          <ul className="flex flex-col gap-1">
            {links.map((l) => (
              <li key={l.href}>
                <a href={withBase(l.href)} onClick={() => setOpen(false)} className="block rounded-md px-3 py-2.5 text-base font-medium hover:bg-[var(--wf-muted)]">{l.label}</a>
              </li>
            ))}
            {authLinks && !loading ? (
              <li>
                <a href={withBase(user ? '/admin' : '/login')} onClick={() => setOpen(false)} className="block rounded-md px-3 py-2.5 text-base font-medium hover:bg-[var(--wf-muted)]">{user ? 'Admin dashboard' : 'Sign in'}</a>
              </li>
            ) : null}
          </ul>
          {ctaLabel && ctaHref ? (
            <a href={withBase(ctaHref)} onClick={() => setOpen(false)} className="mt-3 flex h-11 items-center justify-center rounded-md bg-[var(--wf-primary)] px-4 text-sm font-medium text-[var(--wf-primary-foreground)]">{ctaLabel}</a>
          ) : null}
        </div>
      ) : null}
    </header>
  );
}
`,
  'footer.tsx': `import * as React from 'react';
import { withBase } from '@/lib/base';

export interface FooterProps {
  brand: string;
  tagline?: string;
  columns?: Array<{ title: string; links: Array<{ label: string; href: string }> }>;
  adminHref?: string;
}

export function Footer({ brand, tagline, columns = [], adminHref }: FooterProps) {
  return (
    <footer className="border-t border-[var(--wf-border)] bg-[var(--wf-muted)]">
      <div className="mx-auto grid w-full gap-8 px-4 py-12 sm:px-6 md:grid-cols-2 lg:grid-cols-4 lg:px-8" style={{ maxWidth: 'var(--wf-max-width, 72rem)' }}>
        <div className="lg:col-span-2">
          <p className="text-lg font-bold">{brand}</p>
          {tagline ? <p className="mt-2 max-w-sm text-sm text-[var(--wf-muted-foreground)]">{tagline}</p> : null}
        </div>
        {columns.map((col) => (
          <div key={col.title}>
            <p className="text-sm font-semibold">{col.title}</p>
            <ul className="mt-3 flex flex-col gap-2">
              {col.links.map((l) => (
                <li key={l.href + l.label}>
                  <a href={withBase(l.href)} className="text-sm text-[var(--wf-muted-foreground)] hover:text-[var(--wf-foreground)]">{l.label}</a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-[var(--wf-border)]">
        <div className="mx-auto flex w-full flex-col gap-2 px-4 py-6 text-xs text-[var(--wf-muted-foreground)] sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8" style={{ maxWidth: 'var(--wf-max-width, 72rem)' }}>
          <p>© {new Date().getFullYear()} {brand}. All rights reserved.</p>
          {adminHref ? <a href={withBase(adminHref)} className="underline-offset-4 hover:underline">Admin</a> : null}
        </div>
      </div>
    </footer>
  );
}
`,
  'breadcrumbs.tsx': `import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { withBase } from '@/lib/base';

export interface BreadcrumbsProps {
  items: Array<{ label: string; href?: string }>;
}

export function Breadcrumbs({ items }: BreadcrumbsProps) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-1.5 text-sm text-[var(--wf-muted-foreground)]">
        {items.map((item, i) => (
          <li key={\`\${item.label}-\${i}\`} className="flex items-center gap-1.5">
            {i > 0 ? <ChevronRight aria-hidden="true" className="h-4 w-4" /> : null}
            {item.href && i < items.length - 1 ? (
              <a href={withBase(item.href)} className="hover:text-[var(--wf-foreground)] underline-offset-4 hover:underline">{item.label}</a>
            ) : (
              <span aria-current="page" className="font-medium text-[var(--wf-foreground)]">{item.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
`,
  'sidebar.tsx': `import * as React from 'react';
import { withBase } from '@/lib/base';

export interface SidebarProps {
  title: string;
  items: Array<{ label: string; href: string; active?: boolean }>;
  footer?: React.ReactNode;
}

export function Sidebar({ title, items, footer }: SidebarProps) {
  return (
    <nav aria-label="Admin" className="flex flex-col gap-1 border-b border-[var(--wf-border)] pb-3 md:w-60 md:shrink-0 md:border-b-0 md:border-r md:pb-0 md:pr-4">
      <p className="px-3 pb-2 text-xs font-semibold uppercase tracking-wider text-[var(--wf-muted-foreground)] md:block">{title}</p>
      <ul className="flex gap-1 overflow-x-auto md:flex-col">
        {items.map((item) => (
          <li key={item.href}>
            <a
              href={withBase(item.href)}
              aria-current={item.active ? 'page' : undefined}
              className={\`block whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium transition-colors \${item.active ? 'bg-[var(--wf-primary)] text-[var(--wf-primary-foreground)]' : 'text-[var(--wf-muted-foreground)] hover:bg-[var(--wf-muted)] hover:text-[var(--wf-foreground)]'}\`}
            >
              {item.label}
            </a>
          </li>
        ))}
      </ul>
      {footer ? <div className="mt-auto hidden pt-4 md:block">{footer}</div> : null}
    </nav>
  );
}
`,
  'hero.tsx': `import * as React from 'react';
import { withBase } from '@/lib/base';

export interface HeroProps {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  primaryCtaLabel?: string;
  primaryCtaHref?: string;
  secondaryCtaLabel?: string;
  secondaryCtaHref?: string;
  imageUrl?: string;
  align?: 'left' | 'center';
}

export function Hero({ eyebrow, title, subtitle, primaryCtaLabel, primaryCtaHref, secondaryCtaLabel, secondaryCtaHref, imageUrl, align = 'center' }: HeroProps) {
  const centered = align === 'center' && !imageUrl;
  return (
    <section className={\`relative overflow-hidden \${imageUrl ? 'bg-[var(--wf-muted)]' : ''}\`}>
      {imageUrl ? <img src={imageUrl} alt="" className="absolute inset-0 h-full w-full object-cover opacity-20" /> : null}
      <div className={\`relative mx-auto flex w-full flex-col gap-5 px-4 py-20 sm:px-6 md:py-28 lg:px-8 \${centered ? 'items-center text-center' : 'items-start'} \${imageUrl ? 'lg:max-w-3xl' : ''}\`} style={imageUrl ? undefined : { maxWidth: 'var(--wf-max-width, 72rem)' }}>
        {eyebrow ? <p className="text-sm font-semibold uppercase tracking-widest text-[var(--wf-primary)]">{eyebrow}</p> : null}
        <h1 className="max-w-3xl text-4xl font-bold leading-[1.05] tracking-tight sm:text-5xl lg:text-6xl">{title}</h1>
        {subtitle ? <p className="max-w-2xl text-lg leading-relaxed text-[var(--wf-muted-foreground)] sm:text-xl">{subtitle}</p> : null}
        {primaryCtaLabel || secondaryCtaLabel ? (
          <div className="mt-2 flex flex-wrap items-center gap-3">
            {primaryCtaLabel && primaryCtaHref ? (
              <a href={withBase(primaryCtaHref)} className="inline-flex h-12 items-center rounded-md bg-[var(--wf-primary)] px-6 text-base font-medium text-[var(--wf-primary-foreground)] transition-opacity hover:opacity-90">{primaryCtaLabel}</a>
            ) : null}
            {secondaryCtaLabel && secondaryCtaHref ? (
              <a href={withBase(secondaryCtaHref)} className="inline-flex h-12 items-center rounded-md border border-[var(--wf-border)] px-6 text-base font-medium transition-colors hover:bg-[var(--wf-muted)]">{secondaryCtaLabel}</a>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
`,
  'features.tsx': `import * as React from 'react';
import { withBase } from '@/lib/base';
import * as Icons from 'lucide-react';

export interface FeatureItem { icon?: string; title: string; description: string; }
export interface FeaturesProps {
  title: string;
  subtitle?: string;
  items: FeatureItem[];
  columns?: '2' | '3' | '4';
  variant?: 'cards' | 'plain';
}

const colMap = { '2': 'sm:grid-cols-2', '3': 'sm:grid-cols-2 lg:grid-cols-3', '4': 'sm:grid-cols-2 lg:grid-cols-4' } as const;

function FeatureIcon({ name }: { name?: string }) {
  const map = Icons as unknown as Record<string, React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>>;
  const Cmp = (name && map[name]) || Icons.Sparkles;
  return <Cmp aria-hidden="true" className="h-6 w-6 text-[var(--wf-primary)]" />;
}

export function Features({ title, subtitle, items, columns = '3', variant = 'cards' }: FeaturesProps) {
  return (
    <section className="py-16 md:py-24">
      <div className="mx-auto w-full px-4 sm:px-6 lg:px-8" style={{ maxWidth: 'var(--wf-max-width, 72rem)' }}>
        <div className="max-w-2xl">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h2>
          {subtitle ? <p className="mt-3 text-base leading-relaxed text-[var(--wf-muted-foreground)] sm:text-lg">{subtitle}</p> : null}
        </div>
        <ul className={\`mt-10 grid grid-cols-1 gap-6 \${colMap[columns]}\`}>
          {items.map((item) => (
            <li key={item.title} className={variant === 'cards' ? 'rounded-lg border border-[var(--wf-border)] bg-[var(--wf-card)] p-6' : 'p-1'}>
              <FeatureIcon name={item.icon} />
              <h3 className="mt-4 text-lg font-semibold">{item.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-[var(--wf-muted-foreground)]">{item.description}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
`,
  'testimonials.tsx': `import * as React from 'react';
import { withBase } from '@/lib/base';
import { Star } from 'lucide-react';

export interface Testimonial { quote: string; name: string; role?: string; rating?: number; }
export interface TestimonialsProps { title?: string; items: Testimonial[]; columns?: '2' | '3'; }

export function Testimonials({ title, items, columns = '3' }: TestimonialsProps) {
  return (
    <section className="bg-[var(--wf-muted)] py-16 md:py-24">
      <div className="mx-auto w-full px-4 sm:px-6 lg:px-8" style={{ maxWidth: 'var(--wf-max-width, 72rem)' }}>
        {title ? <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h2> : null}
        <div className={\`mt-10 grid grid-cols-1 gap-6 \${columns === '2' ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-3'}\`}>
          {items.map((t, i) => (
            <figure key={\`\${t.name}-\${i}\`} className="flex flex-col rounded-lg border border-[var(--wf-border)] bg-[var(--wf-card)] p-6">
              {t.rating ? (
                <div className="mb-3 flex items-center gap-0.5" role="img" aria-label={\`Rated \${t.rating} out of 5\`}>
                  {Array.from({ length: 5 }).map((_, s) => (
                    <Star key={s} aria-hidden="true" className={\`h-4 w-4 \${s < (t.rating ?? 0) ? 'fill-current text-amber-500' : 'text-[var(--wf-border)]'}\`} />
                  ))}
                </div>
              ) : null}
              <blockquote className="flex-1 text-base leading-relaxed">“{t.quote}”</blockquote>
              <figcaption className="mt-4 text-sm">
                <span className="font-semibold">{t.name}</span>
                {t.role ? <span className="block text-[var(--wf-muted-foreground)]">{t.role}</span> : null}
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}
`,
  'faq.tsx': `import * as React from 'react';
import { withBase } from '@/lib/base';
import { ChevronDown } from 'lucide-react';

export interface FAQItem { question: string; answer: string; }
export interface FAQProps { title: string; subtitle?: string; items: FAQItem[]; }

export function FAQ({ title, subtitle, items }: FAQProps) {
  return (
    <section className="py-16 md:py-24">
      <div className="mx-auto w-full max-w-3xl px-4 sm:px-6 lg:px-8">
        <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h2>
        {subtitle ? <p className="mt-3 text-base leading-relaxed text-[var(--wf-muted-foreground)]">{subtitle}</p> : null}
        <div className="mt-8 divide-y divide-[var(--wf-border)] rounded-lg border border-[var(--wf-border)]">
          {items.map((item) => (
            <details key={item.question} className="group px-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-base font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wf-ring)] [&::-webkit-details-marker]:hidden">
                {item.question}
                <ChevronDown aria-hidden="true" className="h-5 w-5 shrink-0 text-[var(--wf-muted-foreground)] transition-transform duration-200 group-open:rotate-180" />
              </summary>
              <p className="pb-4 text-sm leading-relaxed text-[var(--wf-muted-foreground)]">{item.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
`,
  'cta-button.tsx': `import * as React from 'react';
import { ArrowRight } from 'lucide-react';
import { withBase } from '@/lib/base';

export interface CTAButtonProps {
  label: string;
  href: string;
  variant?: 'primary' | 'secondary' | 'outline';
  size?: 'md' | 'lg';
}

export function CTAButton({ label, href, variant = 'primary', size = 'lg' }: CTAButtonProps) {
  const styles = {
    primary: 'bg-[var(--wf-primary)] text-[var(--wf-primary-foreground)] hover:opacity-90',
    secondary: 'bg-[var(--wf-secondary)] text-[var(--wf-secondary-foreground)] hover:opacity-90',
    outline: 'border border-[var(--wf-border)] hover:bg-[var(--wf-muted)]',
  } as const;
  return (
    <a href={withBase(href)} className={\`inline-flex items-center gap-2 rounded-md font-medium transition-all \${styles[variant]} \${size === 'lg' ? 'h-12 px-6 text-base' : 'h-11 px-4 text-sm'}\`}>
      {label}
      <ArrowRight aria-hidden="true" className="h-4 w-4" />
    </a>
  );
}
`,
  'pricing.tsx': `import * as React from 'react';
import { Check } from 'lucide-react';
import { withBase } from '@/lib/base';

export interface PricingTier {
  name: string; price: string; period?: string; description?: string; features: string[];
  ctaLabel: string; ctaHref: string; highlighted?: boolean;
}
export interface PricingProps { title: string; subtitle?: string; tiers: PricingTier[]; }

export function Pricing({ title, subtitle, tiers }: PricingProps) {
  return (
    <section className="py-16 md:py-24">
      <div className="mx-auto w-full px-4 sm:px-6 lg:px-8" style={{ maxWidth: 'var(--wf-max-width, 72rem)' }}>
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h2>
          {subtitle ? <p className="mt-3 text-base leading-relaxed text-[var(--wf-muted-foreground)]">{subtitle}</p> : null}
        </div>
        <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-3">
          {tiers.map((tier) => (
            <div key={tier.name} className={\`relative flex flex-col rounded-lg border bg-[var(--wf-card)] p-6 \${tier.highlighted ? 'border-[var(--wf-primary)] ring-1 ring-[var(--wf-primary)]' : 'border-[var(--wf-border)]'}\`}>
              {tier.highlighted ? <span className="absolute -top-3 left-6 rounded-full bg-[var(--wf-primary)] px-2.5 py-0.5 text-xs font-medium text-[var(--wf-primary-foreground)]">Most popular</span> : null}
              <h3 className="text-lg font-semibold">{tier.name}</h3>
              {tier.description ? <p className="mt-1 text-sm text-[var(--wf-muted-foreground)]">{tier.description}</p> : null}
              <p className="mt-4 flex items-baseline gap-1">
                <span className="text-4xl font-bold tracking-tight">{tier.price}</span>
                {tier.period ? <span className="text-sm text-[var(--wf-muted-foreground)]">/{tier.period}</span> : null}
              </p>
              <ul className="mt-6 flex flex-1 flex-col gap-2.5">
                {tier.features.map((f) => (
                  <li key={f} className="flex items-start gap-2 text-sm">
                    <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-[var(--wf-primary)]" />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
              <a href={withBase(tier.ctaHref)} className={\`mt-6 inline-flex h-11 items-center justify-center rounded-md px-4 text-sm font-medium transition-opacity \${tier.highlighted ? 'bg-[var(--wf-primary)] text-[var(--wf-primary-foreground)] hover:opacity-90' : 'border border-[var(--wf-border)] hover:bg-[var(--wf-muted)]'}\`}>
                {tier.ctaLabel}
              </a>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
`,
  'stats-band.tsx': `import * as React from 'react';
import { withBase } from '@/lib/base';

export interface StatsBandProps { title?: string; items: Array<{ value: string; label: string }>; }

export function StatsBand({ title, items }: StatsBandProps) {
  return (
    <section className="border-y border-[var(--wf-border)] py-12">
      <div className="mx-auto w-full px-4 sm:px-6 lg:px-8" style={{ maxWidth: 'var(--wf-max-width, 72rem)' }}>
        {title ? <h2 className="mb-8 text-center text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h2> : null}
        <dl className="grid grid-cols-2 gap-8 text-center md:grid-cols-4">
          {items.map((s) => (
            <div key={s.label}>
              <dt className="order-2 mt-1 text-sm text-[var(--wf-muted-foreground)]">{s.label}</dt>
              <dd className="order-1 text-3xl font-bold tracking-tight sm:text-4xl">{s.value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
`,
  'product-card.tsx': `import * as React from 'react';
import { Badge } from './badge';
import { Button } from './button';
import { withBase } from '@/lib/base';

export interface ProductCardProps {
  name: string; price: string; description?: string; imageUrl?: string; badge?: string; href?: string;
}

export function ProductCard({ name, price, description, imageUrl, badge, href }: ProductCardProps) {
  return (
    <article className="flex flex-col overflow-hidden rounded-lg border border-[var(--wf-border)] bg-[var(--wf-card)]">
      <div className="relative aspect-[4/3] bg-[var(--wf-muted)]">
        {imageUrl ? <img src={imageUrl} alt={name} className="h-full w-full object-cover" loading="lazy" /> : <div className="flex h-full items-center justify-center text-sm text-[var(--wf-muted-foreground)]" aria-hidden="true">{name.slice(0, 1)}</div>}
        {badge ? <span className="absolute left-3 top-3"><Badge variant="success">{badge}</Badge></span> : null}
      </div>
      <div className="flex flex-1 flex-col p-4">
        <h3 className="text-base font-semibold">{href ? <a href={withBase(href)} className="underline-offset-4 hover:underline">{name}</a> : name}</h3>
        {description ? <p className="mt-1 line-clamp-2 text-sm text-[var(--wf-muted-foreground)]">{description}</p> : null}
        <div className="mt-4 flex items-center justify-between gap-2">
          <p className="text-base font-semibold">{price}</p>
          {href ? <Button size="sm" variant="outline" href={withBase(href)}>View</Button> : null}
        </div>
      </div>
    </article>
  );
}
`,
};
