import { describe, expect, it } from 'vitest';
import { TEMPLATES, applyTemplate, createBlueprint, validateBlueprint, resolveBlueprint, packageLockFromPlan, diffBlueprints, patchBlueprint, searchTemplates, getTemplate, TEMPLATE_CATEGORIES } from '../src/index.js';
import type { BlueprintInput } from '@webfactory/shared';

describe('template registry', () => {
  it('has the 9 required categories and validates every template blueprint', () => {
    for (const cat of ['restaurant', 'saas', 'ecommerce', 'portfolio', 'corporate', 'hotel', 'agency', 'blog', 'realestate']) {
      expect(TEMPLATE_CATEGORIES, cat).toContain(cat);
    }
    for (const t of TEMPLATES) {
      const { blueprint, issues } = createBlueprint(applyTemplate(t, { name: `Sample ${t.id}`, slug: `sample-${t.id}` }));
      const plan = resolveBlueprint(blueprint);
      const errors = [...issues, ...plan.warnings].filter((i) => i.severity === 'error');
      expect(errors, `${t.id}: ${errors.map((e) => e.message).join('; ')}`).toEqual([]);
      expect(plan.modules.length).toBeGreaterThan(0);
    }
  });

  it('searchTemplates filters by query, category and tags', () => {
    expect(searchTemplates({ query: 'restaurant' }).map((t) => t.id)).toContain('restaurant-premium');
    expect(searchTemplates({ category: 'saas' }).every((t) => t.category === 'saas')).toBe(true);
    expect(searchTemplates({ tags: ['booking'] }).map((t) => t.id)).toEqual(expect.arrayContaining(['restaurant-premium', 'hotel-boutique']));
    expect(getTemplate('missing-id')).toBeUndefined();
  });

  it('restaurant template resolves the required modules, schema packages and admin resources', () => {
    const t = getTemplate('restaurant-premium')!;
    const { blueprint } = createBlueprint(applyTemplate(t, { name: 'Atlas Restaurant', slug: 'atlas-restaurant' }));
    const plan = resolveBlueprint(blueprint);
    const mods = plan.modules.map((m) => m.name);
    expect(mods).toEqual(expect.arrayContaining(['auth', 'booking', 'products', 'notifications', 'crud']));
    expect(plan.schemas.map((s) => s.name)).toEqual(expect.arrayContaining(['auth', 'booking', 'products', 'notifications']));
    expect(plan.adminResources.map((r) => r.resource)).toEqual(expect.arrayContaining(['reservations', 'products', 'product-categories', 'users', 'notifications']));
    expect(plan.adminResources.find((r) => r.resource === 'reservations')).toMatchObject({ listed: true, visible: true });
    // dependency-first ordering: auth before booking/notifications
    expect(mods.indexOf('auth')).toBeLessThan(mods.indexOf('booking'));
    // idempotent migrations, all non-destructive
    expect(plan.migrations.length).toBe(4);
    expect(plan.migrations.every((m) => !m.destructive)).toBe(true);
    expect(plan.entities.some((e) => e.name === 'Reservation')).toBe(true);
  });
});

describe('blueprint validation', () => {
  const base = (): BlueprintInput => applyTemplate(getTemplate('restaurant-premium')!, { name: 'Test Place', slug: 'test-place' });

  it('accepts a valid template blueprint', () => {
    const r = validateBlueprint(base());
    expect(r.valid).toBe(true);
    expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('rejects route collisions', () => {
    const bp = base();
    bp.pages = [...(bp.pages ?? []), { path: '/', title: 'Dup', description: '', sections: [], auth: 'public', showInNav: false }];
    const r = validateBlueprint(bp);
    expect(r.valid).toBe(false);
    expect(r.issues.some((i) => i.code === 'ROUTE_COLLISION')).toBe(true);
  });

  it('rejects reserved admin route and unknown components', () => {
    const bp = base();
    bp.pages = [{ path: '/admin', title: 'X', description: '', sections: [{ id: 'a', component: 'NopeWidget', props: {} }], auth: 'public', showInNav: false }];
    const r = validateBlueprint(bp);
    const codes = r.issues.map((i) => i.code);
    expect(codes).toContain('RESERVED_ROUTE');
    expect(codes).toContain('UNKNOWN_COMPONENT');
  });

  it('requires the module behind a data component (BookingForm → booking, MenuSection → products)', () => {
    const bp = base();
    bp.modules = [{ name: 'auth', version: '1' }, { name: 'crud', version: '1' }];
    bp.database = { engine: 'postgresql', packages: ['auth'], entities: [] };
    const r = validateBlueprint(bp);
    const missing = r.issues.filter((i) => i.code === 'MISSING_MODULE_FOR_COMPONENT').map((i) => i.message).join(' ');
    expect(missing).toContain('booking');
    expect(missing).toContain('products');
  });

  it('reports missing required props and unknown modules', () => {
    const bp = base();
    bp.pages = [{ path: '/', title: 'Home', description: '', sections: [{ id: 'h', component: 'Hero', props: { subtitle: 'no title' } }], auth: 'public', showInNav: false }];
    bp.modules = [{ name: 'does-not-exist', version: '1' }];
    const r = validateBlueprint(bp);
    const codes = r.issues.map((i) => i.code);
    expect(codes).toContain('MISSING_PROP');
    expect(codes).toContain('UNKNOWN_MODULE');
  });

  it('rejects missing module dependencies and disabled auth with auth-gated pages', () => {
    const bp = base();
    bp.modules = [{ name: 'booking', version: '1' }]; // booking requires auth module
    const r = validateBlueprint(bp);
    expect(r.issues.some((i) => i.code === 'MISSING_MODULE_DEPENDENCY')).toBe(true);
    const bp2 = base();
    bp2.auth = { ...bp2.auth!, enabled: false };
    bp2.pages = [{ path: '/', title: 'Account', description: '', sections: [], auth: 'authenticated' }];
    const r2 = validateBlueprint(bp2);
    expect(r2.issues.some((i) => i.code === 'AUTH_REQUIRED')).toBe(true);
  });

  it('rejects invalid hostnames and invalid slugs', () => {
    const bp = base();
    bp.domain = { hostname: 'not a host', baseDomain: null, requireApproval: true };
    const r = validateBlueprint(bp);
    expect(r.issues.some((i) => i.code === 'HOSTNAME_INVALID')).toBe(true);
    const bad = { ...base(), project: { ...base().project, slug: 'Has Spaces' } };
    expect(validateBlueprint(bad).valid).toBe(false);
  });

  it('emits ambiguity questions for the website type (FR-BP-06)', () => {
    const r = validateBlueprint(base());
    expect(r.issues.some((i) => i.severity === 'question' && i.code === 'RESTAURANT_EXPECTATION')).toBe(true);
  });

  it('normalises modules/schemas dependency closure', () => {
    const input = applyTemplate(getTemplate('ecommerce-modern')!, { name: 'Shop', slug: 'shop' });
    input.modules = [{ name: 'orders', version: '1' }, { name: 'notifications', version: '1' }];
    input.database = { engine: 'postgresql', packages: [], entities: [] };
    const { blueprint } = createBlueprint(input);
    const names = blueprint.modules.map((m) => m.name);
    expect(names).toEqual(expect.arrayContaining(['orders', 'customers', 'products', 'auth', 'crud']));
    expect(blueprint.database.packages).toEqual(expect.arrayContaining(['orders', 'customers', 'products', 'auth']));
    // auth precedes customers which precedes orders in resolved migrations
    const plan = resolveBlueprint(blueprint);
    const pkgOrder = plan.migrations.map((m) => m.package);
    expect(pkgOrder.indexOf('auth')).toBeLessThan(pkgOrder.indexOf('customers'));
    expect(pkgOrder.indexOf('customers')).toBeLessThan(pkgOrder.indexOf('orders'));
  });
});

describe('blueprint versioning helpers', () => {
  it('patchBlueprint merges nested top-level objects and replaces arrays', () => {
    const t = getTemplate('saas-starter')!;
    const { blueprint } = createBlueprint(applyTemplate(t, { name: 'SaaS', slug: 'saas' }));
    const patched = patchBlueprint(blueprint, { design: { ...blueprint.design, theme: 'dark' }, pages: [{ path: '/', title: 'Home', description: '', sections: [], auth: 'public', showInNav: false }] });
    const { blueprint: next } = createBlueprint(patched);
    expect(next.design.theme).toBe('dark');
    expect(next.pages).toHaveLength(1);
    expect(diffBlueprints(blueprint, next)).toEqual(expect.arrayContaining(['design system changed']));
  });

  it('packageLockFromPlan pins every resolved package', () => {
    const { blueprint } = createBlueprint(applyTemplate(getTemplate('restaurant-premium')!, { name: 'Lock', slug: 'lock' }));
    const lock = packageLockFromPlan(resolveBlueprint(blueprint));
    expect(lock.filter((l) => l.kind === 'module').map((l) => l.name)).toEqual(expect.arrayContaining(['auth', 'booking', 'products']));
    expect(lock.filter((l) => l.kind === 'schema').length).toBeGreaterThanOrEqual(4);
  });
});
