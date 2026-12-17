/** Data-driven business components (fetch from the generated site's own API). */
export const COMPONENT_SOURCES_3: Record<string, string> = {
  'menu-section.tsx': `'use client';
import * as React from 'react';
import { withBase } from '@/lib/base';

export interface MenuSectionProps {
  title?: string;
  subtitle?: string;
  emptyMessage?: string;
  showPrices?: boolean;
  columns?: '1' | '2';
}

interface Category { id: string; name: string; description: string | null; products: Array<{ id: string; name: string; description: string | null; price_cents: number; currency: string; featured: boolean }>; }

function money(cents: number, currency: string) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD' }).format(cents / 100);
}

export function MenuSection({ title = 'Menu', subtitle, emptyMessage = 'Menu coming soon.', showPrices = true, columns = '2' }: MenuSectionProps) {
  const [cats, setCats] = React.useState<Category[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    let alive = true;
    fetch(withBase('/api/menu'))
      .then((r) => { if (!r.ok) throw new Error('Could not load the menu'); return r.json(); })
      .then((d: { categories: Category[] }) => { if (alive) setCats(d.categories); })
      .catch((e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, []);
  return (
    <section id="menu" className="py-16 md:py-24">
      <div className="mx-auto w-full px-4 sm:px-6 lg:px-8" style={{ maxWidth: 'var(--wf-max-width, 72rem)' }}>
        <div className="max-w-2xl">
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h2>
          {subtitle ? <p className="mt-3 text-base leading-relaxed text-[var(--wf-muted-foreground)] sm:text-lg">{subtitle}</p> : null}
        </div>
        {error ? <p role="alert" className="mt-8 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">{error}</p> : null}
        {!cats && !error ? <p aria-busy="true" className="mt-10 text-sm text-[var(--wf-muted-foreground)]">Loading menu…</p> : null}
        {cats && cats.length === 0 ? <p className="mt-10 rounded-lg border border-dashed border-[var(--wf-border)] px-4 py-10 text-center text-sm text-[var(--wf-muted-foreground)]">{emptyMessage}</p> : null}
        {cats && cats.length > 0 ? (
          <div className={\`mt-10 grid grid-cols-1 gap-x-12 gap-y-10 \${columns === '2' ? 'lg:grid-cols-2' : ''}\`}>
            {cats.map((cat) => (
              <div key={cat.id}>
                <h3 className="border-b border-[var(--wf-border)] pb-2 text-xs font-semibold uppercase tracking-widest text-[var(--wf-primary)]">{cat.name}</h3>
                {cat.description ? <p className="mt-2 text-sm text-[var(--wf-muted-foreground)]">{cat.description}</p> : null}
                <ul className="mt-4 flex flex-col gap-4">
                  {cat.products.map((p) => (
                    <li key={p.id} className="flex items-baseline justify-between gap-4">
                      <div>
                        <p className="font-medium">{p.name}{p.featured ? <span className="ml-2 text-xs font-semibold uppercase tracking-wide text-[var(--wf-primary)]">Signature</span> : null}</p>
                        {p.description ? <p className="mt-0.5 text-sm text-[var(--wf-muted-foreground)]">{p.description}</p> : null}
                      </div>
                      {showPrices ? <p className="shrink-0 font-semibold tabular-nums">{money(p.price_cents, p.currency)}</p> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
`,
  'booking-form.tsx': `'use client';
import * as React from 'react';
import { withBase } from '@/lib/base';

export interface BookingFormProps {
  title?: string;
  description?: string;
  minPartySize?: number;
  maxPartySize?: number;
  successMessage?: string;
}

export function BookingForm({ title = 'Reserve a table', description, minPartySize = 1, maxPartySize = 12, successMessage = "Thanks! We'll confirm your reservation shortly." }: BookingFormProps) {
  const [status, setStatus] = React.useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  const formRef = React.useRef<HTMLFormElement>(null);
  const parties = Array.from({ length: Math.max(1, maxPartySize - minPartySize + 1) }, (_, i) => String(minPartySize + i));

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const body = Object.fromEntries(fd.entries());
    const errs: Record<string, string> = {};
    if (!String(body.customer_name ?? '').trim()) errs.customer_name = 'Please enter your name.';
    if (!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(String(body.email ?? ''))) errs.email = 'Please enter a valid email address.';
    if (!body.date) errs.date = 'Please choose a date.';
    if (!body.time) errs.time = 'Please choose a time.';
    setFieldErrors(errs);
    if (Object.keys(errs).length > 0) { setStatus({ type: 'error', text: 'Please fix the highlighted fields.' }); return; }
    setSubmitting(true);
    setStatus(null);
    try {
      const res = await fetch(withBase('/api/reservations'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, party_size: Number(body.party_size) }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatus({ type: 'error', text: data?.error?.message ?? 'Could not submit your reservation. Please try again.' });
        if (data?.error?.details?.fields) setFieldErrors(data.error.details.fields);
      } else {
        setStatus({ type: 'success', text: successMessage });
        formRef.current?.reset();
      }
    } catch {
      setStatus({ type: 'error', text: 'Network error. Please try again.' });
    } finally {
      setSubmitting(false);
    }
  }

  const cls = 'h-11 w-full rounded-md border border-[var(--wf-border)] bg-[var(--wf-background)] px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wf-ring)]';
  return (
    <section id="reservations" className="py-16 md:py-24">
      <div className="mx-auto w-full px-4 sm:px-6 lg:px-8" style={{ maxWidth: 'var(--wf-max-width, 72rem)' }}>
        <div className="mx-auto max-w-2xl rounded-lg border border-[var(--wf-border)] bg-[var(--wf-card)] p-6 sm:p-8">
          <h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
          {description ? <p className="mt-2 text-sm text-[var(--wf-muted-foreground)]">{description}</p> : null}
          {status ? (
            <div role="status" aria-live="polite" className={\`mt-5 rounded-md border px-4 py-3 text-sm \${status.type === 'success' ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-red-300 bg-red-50 text-red-900'}\`}>{status.text}</div>
          ) : null}
          <form ref={formRef} onSubmit={onSubmit} noValidate className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <label htmlFor="bf-name" className="text-sm font-medium">Full name</label>
              <input id="bf-name" name="customer_name" required autoComplete="name" className={cls} aria-invalid={!!fieldErrors.customer_name} aria-describedby={fieldErrors.customer_name ? 'bf-name-err' : undefined} />
              {fieldErrors.customer_name ? <p id="bf-name-err" className="text-xs font-medium text-[var(--wf-destructive)]">{fieldErrors.customer_name}</p> : null}
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="bf-email" className="text-sm font-medium">Email</label>
              <input id="bf-email" name="email" type="email" required autoComplete="email" className={cls} aria-invalid={!!fieldErrors.email} aria-describedby={fieldErrors.email ? 'bf-email-err' : undefined} />
              {fieldErrors.email ? <p id="bf-email-err" className="text-xs font-medium text-[var(--wf-destructive)]">{fieldErrors.email}</p> : null}
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="bf-phone" className="text-sm font-medium">Phone <span className="font-normal text-[var(--wf-muted-foreground)]">(optional)</span></label>
              <input id="bf-phone" name="phone" type="tel" autoComplete="tel" className={cls} />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="bf-date" className="text-sm font-medium">Date</label>
              <input id="bf-date" name="date" type="date" required className={cls} aria-invalid={!!fieldErrors.date} />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="bf-time" className="text-sm font-medium">Time</label>
              <input id="bf-time" name="time" type="time" required className={cls} aria-invalid={!!fieldErrors.time} />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="bf-party" className="text-sm font-medium">Party size</label>
              <select id="bf-party" name="party_size" defaultValue="2" className={cls}>
                {parties.map((n) => <option key={n} value={n}>{n} {n === '1' ? 'guest' : 'guests'}</option>)}
              </select>
            </div>
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <label htmlFor="bf-notes" className="text-sm font-medium">Special requests <span className="font-normal text-[var(--wf-muted-foreground)]">(optional)</span></label>
              <textarea id="bf-notes" name="notes" rows={3} className="w-full rounded-md border border-[var(--wf-border)] bg-[var(--wf-background)] px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wf-ring)]" />
            </div>
            <div className="sm:col-span-2">
              <button type="submit" disabled={submitting} aria-busy={submitting || undefined} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-md bg-[var(--wf-primary)] px-6 text-base font-medium text-[var(--wf-primary-foreground)] transition-opacity hover:opacity-90 disabled:opacity-60 sm:w-auto">
                {submitting ? 'Submitting…' : 'Request reservation'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}
`,
  'contact-section.tsx': `'use client';
import * as React from 'react';
import { withBase } from '@/lib/base';

export interface ContactSectionProps {
  title?: string;
  description?: string;
  email?: string;
  phone?: string;
  address?: string;
  hours?: string;
}

export function ContactSection({ title = 'Get in touch', description, email, phone, address, hours }: ContactSectionProps) {
  const [status, setStatus] = React.useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const body = Object.fromEntries(new FormData(form).entries());
    setSubmitting(true);
    setStatus(null);
    try {
      const res = await fetch(withBase('/api/contact'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setStatus({ type: 'error', text: data?.error?.message ?? 'Could not send your message.' });
      else { setStatus({ type: 'success', text: 'Thanks — your message was sent.' }); form.reset(); }
    } catch {
      setStatus({ type: 'error', text: 'Network error. Please try again.' });
    } finally {
      setSubmitting(false);
    }
  }
  const cls = 'h-11 w-full rounded-md border border-[var(--wf-border)] bg-[var(--wf-background)] px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wf-ring)]';
  return (
    <section id="contact" className="py-16 md:py-24">
      <div className="mx-auto grid w-full grid-cols-1 gap-10 px-4 sm:px-6 lg:grid-cols-2 lg:px-8" style={{ maxWidth: 'var(--wf-max-width, 72rem)' }}>
        <div>
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h2>
          {description ? <p className="mt-3 text-base leading-relaxed text-[var(--wf-muted-foreground)]">{description}</p> : null}
          <address className="mt-6 flex flex-col gap-2 text-sm not-italic">
            {address ? <p>{address}</p> : null}
            {phone ? <p><a className="underline-offset-4 hover:underline" href={\`tel:\${phone.replace(/[^+\\d]/g, '')}\`}>{phone}</a></p> : null}
            {email ? <p><a className="underline-offset-4 hover:underline" href={\`mailto:\${email}\`}>{email}</a></p> : null}
            {hours ? <p className="text-[var(--wf-muted-foreground)]">{hours}</p> : null}
          </address>
        </div>
        <form onSubmit={onSubmit} className="flex flex-col gap-4 rounded-lg border border-[var(--wf-border)] bg-[var(--wf-card)] p-6">
          {status ? <div role="status" aria-live="polite" className={\`rounded-md border px-4 py-3 text-sm \${status.type === 'success' ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-red-300 bg-red-50 text-red-900'}\`}>{status.text}</div> : null}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5"><label htmlFor="ct-name" className="text-sm font-medium">Name</label><input id="ct-name" name="name" required className={cls} /></div>
            <div className="flex flex-col gap-1.5"><label htmlFor="ct-email" className="text-sm font-medium">Email</label><input id="ct-email" name="email" type="email" required className={cls} /></div>
          </div>
          <div className="flex flex-col gap-1.5"><label htmlFor="ct-subject" className="text-sm font-medium">Subject</label><input id="ct-subject" name="subject" className={cls} /></div>
          <div className="flex flex-col gap-1.5"><label htmlFor="ct-message" className="text-sm font-medium">Message</label><textarea id="ct-message" name="message" rows={4} required className="w-full rounded-md border border-[var(--wf-border)] bg-[var(--wf-background)] px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--wf-ring)]" /></div>
          <button type="submit" disabled={submitting} aria-busy={submitting || undefined} className="inline-flex h-11 items-center justify-center rounded-md bg-[var(--wf-primary)] px-4 text-sm font-medium text-[var(--wf-primary-foreground)] hover:opacity-90 disabled:opacity-60">{submitting ? 'Sending…' : 'Send message'}</button>
        </form>
      </div>
    </section>
  );
}
`,
  'product-grid.tsx': `'use client';
import * as React from 'react';
import { withBase } from '@/lib/base';

export interface ProductGridProps {
  title?: string;
  subtitle?: string;
  variant?: 'grid' | 'featured';
}
interface Product { id: string; name: string; description: string | null; price_cents: number; currency: string; image_url: string | null; featured: boolean; }

function money(cents: number, currency: string) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD' }).format(cents / 100);
}

export function ProductGrid({ title = 'Shop', subtitle, variant = 'grid' }: ProductGridProps) {
  const [items, setItems] = React.useState<Product[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    let alive = true;
    fetch(withBase('/api/products?limit=12'))
      .then((r) => { if (!r.ok) throw new Error('Could not load products'); return r.json(); })
      .then((d: { items: Product[] }) => { if (alive) setItems(d.items); })
      .catch((e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, []);
  return (
    <section className="py-16 md:py-24">
      <div className="mx-auto w-full px-4 sm:px-6 lg:px-8" style={{ maxWidth: 'var(--wf-max-width, 72rem)' }}>
        <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h2>
        {subtitle ? <p className="mt-3 max-w-2xl text-base leading-relaxed text-[var(--wf-muted-foreground)]">{subtitle}</p> : null}
        {error ? <p role="alert" className="mt-8 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">{error}</p> : null}
        {!items && !error ? <p aria-busy="true" className="mt-10 text-sm text-[var(--wf-muted-foreground)]">Loading products…</p> : null}
        {items && items.length === 0 ? <p className="mt-10 rounded-lg border border-dashed border-[var(--wf-border)] px-4 py-10 text-center text-sm text-[var(--wf-muted-foreground)]">No products yet.</p> : null}
        {items && items.length > 0 ? (
          <div className="mt-10 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 lg:gap-6">
            {items.map((p) => (
              <article key={p.id} className="flex flex-col overflow-hidden rounded-lg border border-[var(--wf-border)] bg-[var(--wf-card)]">
                <div className="aspect-[4/3] bg-[var(--wf-muted)]">{p.image_url ? <img src={p.image_url} alt={p.name} className="h-full w-full object-cover" loading="lazy" /> : null}</div>
                <div className="flex flex-1 flex-col p-4">
                  <h3 className="font-semibold">{p.name}</h3>
                  {p.description ? <p className="mt-1 line-clamp-2 text-sm text-[var(--wf-muted-foreground)]">{p.description}</p> : null}
                  <p className="mt-3 font-semibold tabular-nums">{money(p.price_cents, p.currency)}</p>
                </div>
              </article>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
`,
};
