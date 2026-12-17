import { describe, expect, it } from 'vitest';
import { createBlueprint, resolveBlueprint, applyTemplate, getTemplate } from '@webfactory/blueprint';
import { generateWorkspace, WorkspaceWriter, navLinks, colorVars, resolvedResourceDescriptors } from '../src/index.js';
import type { BlueprintWriter } from '../src/files.js';
void (null as unknown as BlueprintWriter);

function build(templateId: string, name: string, slug: string) {
  const t = getTemplate(templateId)!;
  const { blueprint } = createBlueprint(applyTemplate(t, { name, slug }));
  const plan = resolveBlueprint(blueprint);
  const w = new WorkspaceWriter('/tmp/unused');
  generateWorkspace(w, blueprint, plan);
  return { blueprint, plan, w, files: w.files };
}

describe('generator — restaurant (Atlas Restaurant)', () => {
  const { blueprint, plan, files } = build('restaurant-premium', 'Atlas Restaurant', 'atlas-restaurant');

  it('emits the full project scaffold', () => {
    for (const f of ['package.json', 'tsconfig.json', 'next.config.mjs', 'postcss.config.mjs', 'Dockerfile', '.dockerignore', '.env.example', 'README.md', 'generated-manifest.json', 'server/index.ts', 'server/db.ts', 'server/auth.ts', 'server/config.ts', 'server/migrations.ts', 'server/resources.ts', 'app/layout.tsx', 'app/globals.css', 'app/page.tsx']) {
      expect(files.has(f), f).toBe(true);
    }
  });

  it('Dockerfile runs non-root with a healthcheck and exposes PORT', () => {
    const d = files.get('Dockerfile')!;
    expect(d).toMatch(/USER app/);
    expect(d).toMatch(/HEALTHCHECK/);
    expect(d).toMatch(/\/api\/health/);
    expect(d).toMatch(/useradd --system/);
    expect(d).toMatch(/FROM node:22-bookworm-slim/);
  });

  it('includes the selected backend modules and routes', () => {
    for (const m of ['auth', 'booking', 'products', 'notifications']) {
      expect(files.has(`server/modules/${m}.ts`), m).toBe(true);
    }
    const index = files.get('server/index.ts')!;
    expect(index).toContain("import { register as register_auth } from './modules/auth'");
    expect(index).toContain('register_auth(app)');
    expect(files.get('server/modules/booking.ts')!).toContain("app.post('/api/reservations'");
    expect(files.get('server/modules/products.ts')!).toContain("app.get('/api/menu'");
    expect(files.get('server/modules/auth.ts')!).toContain("app.post('/api/auth/login'");
    expect(files.get('server/modules/notifications.ts')!).toContain("app.post('/api/contact'");
  });

  it('generates SQL migrations in dependency order with tracking', () => {
    const migs = [...files.keys()].filter((k) => k.startsWith('server/migrations/')).sort();
    expect(migs).toEqual(['server/migrations/0001_auth_0001_init.sql', 'server/migrations/0002_booking_0001_init.sql', 'server/migrations/0003_products_0001_init.sql', 'server/migrations/0004_notifications_0001_init.sql']);
    expect(files.get(migs[0]!)!).toContain('CREATE TABLE IF NOT EXISTS site_users');
    expect(files.get(migs[1]!)!).toContain('CREATE TABLE IF NOT EXISTS reservations');
    expect(files.get('server/migrations.ts')!).toContain('_wf_migrations');
  });

  it('copies every used registry component and renders page sections', () => {
    for (const c of ['Hero', 'MenuSection', 'BookingForm', 'ContactSection', 'Testimonials', 'Features', 'StatsBand']) {
      expect(plan.components.some((x) => x.name === c), c).toBe(true);
    }
    expect(files.has('components/registry/hero.tsx')).toBe(true);
    expect(files.has('components/registry/menu-section.tsx')).toBe(true);
    expect(files.has('components/registry/booking-form.tsx')).toBe(true);
    const page = files.get('app/page.tsx')!;
    expect(page).toContain('<Hero');
    expect(page).toContain('<MenuSection');
    expect(page).toContain('<BookingForm');
    expect(page).toContain('<Navbar');
    expect(page).toContain('<Footer');
  });

  it('applies the blueprint design tokens as CSS variables', () => {
    const vars = colorVars(blueprint);
    expect(vars['--wf-primary']).toBe('#8b3a1f');
    expect(files.get('app/globals.css')!).toContain('--wf-primary: #8b3a1f;');
    expect(files.get('app/globals.css')!).toContain('Playfair Display');
    expect(files.get('app/globals.css')!).toContain('fonts.googleapis.com');
  });

  it('derives navigation from nav-labelled sections', () => {
    const links = navLinks(blueprint);
    expect(links.map((l) => l.label)).toEqual(expect.arrayContaining(['Menu', 'Reservations', 'Contact']));
    expect(links.find((l) => l.label === 'Menu')?.href).toBe('/#menu');
  });

  it('generates the admin dashboard for all resolved resources behind auth', () => {
    expect(resolvedResourceDescriptors(plan).map((r) => r.resource)).toEqual(expect.arrayContaining(['reservations', 'products', 'product-categories', 'users', 'notifications']));
    for (const r of ['reservations', 'products', 'product-categories', 'users', 'notifications']) {
      expect(files.has(`app/admin/${r}/page.tsx`), r).toBe(true);
      expect(files.has(`app/admin/${r}/new/page.tsx`), r).toBe(true);
      expect(files.has(`app/admin/${r}/[id]/page.tsx`), r).toBe(true);
      expect(files.has(`app/admin/${r}/[id]/edit/page.tsx`), r).toBe(true);
    }
    expect(files.get('app/admin/page.tsx')!).toContain('OverviewClient');
    expect(files.get('app/admin/layout.tsx')!).toContain('getAdminUser');
    expect(files.get('app/admin/layout.tsx')!).toContain('Admin access required');
    expect(files.get('components/admin/admin-client.tsx')!).toContain('use client');
    expect(files.get('components/admin/admin-client.tsx')!).toMatch(/Loading…/);
    expect(files.get('components/admin/admin-client.tsx')!).toMatch(/No \{resource\.label\.toLowerCase\(\)\} yet/);
    expect(files.get('components/admin/admin-client.tsx')!).toContain('canWrite');
  });

  it('admin CRUD validates whole numbers, maps DB errors, and renders reference fields as dropdowns', () => {
    const res = files.get('server/resources.ts')!;
    expect(res).toContain('function validateField');
    expect(res).toContain('whole number');
    expect(res).toContain('function dbErrorResponse');
    expect(res).toContain('23503');
    expect(res).toContain('23514');
    const client = files.get('components/admin/admin-client.tsx')!;
    expect(client).toContain('refOptions');
    expect(client).toContain('f.reference ?');
    expect(client).toContain('step={f.type === \'number\' ? 1 : undefined}');
    // admin api() must not send a JSON content-type on bodyless requests (DELETE) — Fastify rejects that with 400
    expect(client).toContain("if (init?.body !== undefined && init?.body !== null && !headers['Content-Type'])");
    expect(client).not.toContain("headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) }");
  });

  it('writes real validation and query handling in generated REST endpoints', () => {
    const res = files.get('server/resources.ts')!;
    expect(res).toContain("app.get('/api/admin/stats'");
    expect(res).toContain('ILIKE');
    expect(res).toContain('requireAdmin(req, reply, true)');
    expect(res).toContain('LIMIT $');
    expect(res).toContain('INSERT INTO');
    expect(res).toContain('DELETE FROM');
  });

  it('includes auth provider, login page, and logout/session cookies', () => {
    expect(files.has('components/auth-provider.tsx')).toBe(true);
    expect(files.has('components/login-form.tsx')).toBe(true);
    expect(files.has('app/login/page.tsx')).toBe(true);
    const auth = files.get('server/auth.ts')!;
    expect(auth).toContain('HttpOnly');
    expect(auth).toContain("SameSite=Lax");
    expect(auth).toContain('scrypt');
    expect(auth).toContain('timingSafeEqual');
  });

  it('never writes platform secrets or connection strings into generated source', () => {
    const all = [...files.values()].join('\n');
    expect(all).not.toContain('SESSION_SECRET=dev-session-secret');
    expect(all).not.toContain('webfactory:webfactory@');
    expect(all).not.toContain('CF_API_TOKEN=');
    expect(all).not.toContain('your-super-secret-owner-password');
    // The only postgres URL is the .env.example placeholder for the site's own DB.
    const urls = all.match(/postgres:\/\/[^\s'"`]+/g) ?? [];
    expect(urls.every((u) => /^postgres:\/\/site_user:password@localhost:5432\//.test(u))).toBe(true);
  });

  it('is deterministic across runs (ignoring generatedAt timestamp and absolute paths)', () => {
    const a = build('restaurant-premium', 'Atlas Restaurant', 'atlas-restaurant').files;
    const b = build('restaurant-premium', 'Atlas Restaurant', 'atlas-restaurant').files;
    expect([...a.keys()]).toEqual([...b.keys()]);
    for (const key of a.keys()) {
      if (key === 'generated-manifest.json') continue;
      expect(a.get(key), key).toBe(b.get(key));
    }
  });
});

describe('generator — other templates', () => {
  for (const [id, slug] of [['portfolio-minimal', 'portfolio-minimal'], ['ecommerce-modern', 'ecommerce-modern'], ['saas-starter', 'saas-starter'], ['blog-editorial', 'blog-editorial'], ['hotel-boutique', 'hotel-boutique'], ['realestate-listings', 'realestate-listings'], ['agency-creative', 'agency-creative'], ['corporate-professional', 'corporate-professional']] as const) {
    it(`generates ${id} cleanly`, () => {
      const { plan, files } = build(id, id, slug);
      expect(files.size).toBeGreaterThan(20);
      expect(files.has('server/index.ts')).toBe(true);
      expect(files.has('Dockerfile')).toBe(true);
      // no admin routes when admin/auth disabled
      if (id === 'portfolio-minimal') {
        expect(plan.adminResources.length).toBe(0);
        expect([...files.keys()].some((k) => k.startsWith('app/admin/'))).toBe(false);
      }
    });
  }
});
