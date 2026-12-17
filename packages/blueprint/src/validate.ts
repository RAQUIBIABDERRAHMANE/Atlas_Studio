import {
  blueprintSchema,
  BLUEPRINT_SCHEMA_VERSION,
  slugify,
  type Blueprint,
  type BlueprintInput,
  type BlueprintIssue,
  type ComponentManifest,
} from '@webfactory/shared';
import { COMPONENT_BY_NAME, getComponent } from '@webfactory/registry-components';
import { MODULE_BY_NAME } from '@webfactory/registry-modules';
import { SCHEMA_BY_NAME, resolveSchemaPackages } from '@webfactory/registry-schemas';

/** Components that require a backend resource to be present to work. */
export const COMPONENT_REQUIREMENTS: Record<string, { modules?: string[]; schemas?: string[]; when?: (props: Record<string, unknown>) => boolean }> = {
  MenuSection: { modules: ['products'] },
  ProductGrid: { modules: ['products'] },
  BookingForm: { modules: ['booking'] },
  ContactSection: { modules: ['notifications'] },
};

/** Website-type defaults for QA questions (FR-BP-06). */
const TYPE_HINTS: Record<string, Array<{ code: string; message: string; options?: string[] }>> = {
  restaurant: [{ code: 'RESTAURANT_EXPECTATION', message: 'Restaurant sites typically include a Menu and Reservations. Confirm modules: products (menu), booking (reservations), auth, notifications.' }],
  saas: [{ code: 'SAAS_EXPECTATION', message: 'Confirm whether the SaaS needs pricing tiers and user accounts (auth).' }],
  ecommerce: [{ code: 'ECOM_EXPECTATION', message: 'E-commerce sites need products, customers and orders modules.' }],
};

export interface ValidationResult {
  valid: boolean;
  blueprint: Blueprint | null;
  issues: BlueprintIssue[];
}

/**
 * Full blueprint validation (FR-BP-03): syntax (Zod), route collisions,
 * component existence + prop validation, module dependency resolution,
 * schema compatibility, and policy checks. Never throws.
 */
export function validateBlueprint(input: unknown): ValidationResult {
  const issues: BlueprintIssue[] = [];
  const parsed = blueprintSchema.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      issues.push({ severity: 'error', code: 'SCHEMA', path: issue.path.join('.'), message: issue.message });
    }
    return { valid: false, blueprint: null, issues };
  }
  const bp = parsed.data;

  // ── Routes: collisions and shape ───────────────────────────────────────────
  const seenPaths = new Map<string, number>();
  bp.pages.forEach((page, i) => {
    const norm = page.path.length > 1 ? page.path.replace(/\/+$/, '') : page.path;
    const prev = seenPaths.get(norm);
    if (prev !== undefined) {
      issues.push({ severity: 'error', code: 'ROUTE_COLLISION', path: `pages.${i}.path`, message: `Route '${norm}' is declared twice (pages.${prev} and pages.${i})` });
    }
    seenPaths.set(norm, i);
    if (page.path === '/admin' || page.path.startsWith('/admin/')) {
      issues.push({ severity: 'error', code: 'RESERVED_ROUTE', path: `pages.${i}.path`, message: "The '/admin' path is reserved for the generated admin dashboard" });
    }
    if (page.path === '/login' || page.path === '/api') {
      issues.push({ severity: 'error', code: 'RESERVED_ROUTE', path: `pages.${i}.path`, message: `The '${page.path}' path is reserved` });
    }
    if (!bp.auth.enabled && page.auth !== 'public') {
      issues.push({ severity: 'error', code: 'AUTH_REQUIRED', path: `pages.${i}.auth`, message: `Page '${page.path}' requires authentication but auth is disabled in the blueprint` });
    }
    // Components exist?
    page.sections.forEach((section, j) => {
      const comp = getComponent(section.component);
      if (!comp) {
        issues.push({ severity: 'error', code: 'UNKNOWN_COMPONENT', path: `pages.${i}.sections.${j}.component`, message: `Component '${section.component}' is not in the component registry` });
        return;
      }
      if (section.variant && !comp.variants.some((v) => v.name === section.variant)) {
        issues.push({ severity: 'warning', code: 'UNKNOWN_VARIANT', path: `pages.${i}.sections.${j}.variant`, message: `Variant '${section.variant}' is not declared for ${comp.name}; the default will be used` });
      }
      checkRequiredProps(comp, section.props, `pages.${i}.sections.${j}.props`, issues);
      const req = COMPONENT_REQUIREMENTS[comp.name];
      if (req?.modules) {
        for (const mod of req.modules) {
          if (!bp.modules.some((m) => m.name === mod)) {
            issues.push({ severity: 'error', code: 'MISSING_MODULE_FOR_COMPONENT', path: `pages.${i}.sections.${j}.component`, message: `Component '${comp.name}' needs the '${mod}' backend module (add {"name":"${mod}"} to modules)` });
          }
        }
      }
    });
  });

  // ── Component refs exist ───────────────────────────────────────────────────
  bp.components.forEach((ref, i) => {
    if (!COMPONENT_BY_NAME.has(ref.name)) {
      issues.push({ severity: 'error', code: 'UNKNOWN_COMPONENT', path: `components.${i}.name`, message: `Component '${ref.name}' is not in the component registry` });
    }
  });

  // ── Modules: existence, dependencies, cycles ───────────────────────────────
  const moduleNames = [...new Set(bp.modules.map((m) => m.name))];
  for (let i = 0; i < bp.modules.length; i++) {
    const m = bp.modules[i]!;
    if (!MODULE_BY_NAME.has(m.name)) {
      issues.push({ severity: 'error', code: 'UNKNOWN_MODULE', path: `modules.${i}.name`, message: `Backend module '${m.name}' is not in the module registry`, options: [...MODULE_BY_NAME.keys()] });
    }
  }
  const moduleSet = new Set(moduleNames);
  for (const name of moduleNames) {
    const m = MODULE_BY_NAME.get(name);
    if (!m) continue;
    for (const dep of m.dependencies) {
      if (!moduleSet.has(dep.name)) {
        issues.push({ severity: 'error', code: 'MISSING_MODULE_DEPENDENCY', path: 'modules', message: `Module '${name}' requires '${dep.name}' — add {"name":"${dep.name}"} to modules` });
      }
    }
  }
  try {
    // Cycle detection walks the full registry graph for selected modules.
    detectModuleCycle(moduleNames);
  } catch (e) {
    issues.push({ severity: 'error', code: 'MODULE_CYCLE', path: 'modules', message: (e as Error).message });
  }

  // ── Database packages ──────────────────────────────────────────────────────
  const schemaNames = [...new Set(bp.database.packages)];
  for (const s of schemaNames) {
    if (!SCHEMA_BY_NAME.has(s)) {
      issues.push({ severity: 'error', code: 'UNKNOWN_SCHEMA', path: 'database.packages', message: `Database schema package '${s}' is not in the schema registry`, options: [...SCHEMA_BY_NAME.keys()] });
    }
  }
  // Every module's schema packages must be present (or auto-added by the resolver).
  for (const name of moduleNames) {
    const m = MODULE_BY_NAME.get(name);
    if (!m) continue;
    for (const sp of m.schemaPackages) {
      if (!schemaNames.includes(sp.name)) {
        issues.push({ severity: 'warning', code: 'SCHEMA_AUTO_ADDED', path: 'database.packages', message: `Schema package '${sp.name}' is required by module '${name}' and will be added automatically` });
      }
    }
  }
  try {
    resolveSchemaPackages(collectSchemaClosure([...schemaNames, ...moduleNames.flatMap((n) => MODULE_BY_NAME.get(n)?.schemaPackages.map((s) => s.name) ?? [])]));
  } catch (e) {
    issues.push({ severity: 'error', code: 'SCHEMA_RESOLUTION', path: 'database.packages', message: (e as Error).message });
  }

  // ── Auth / admin / roles ───────────────────────────────────────────────────
  if (bp.admin.enabled && !bp.auth.enabled) {
    issues.push({ severity: 'warning', code: 'ADMIN_WITHOUT_AUTH', path: 'auth.enabled', message: 'Admin dashboard is enabled but auth is disabled; admin pages will be inaccessible. Enable auth or disable admin.' });
  }
  if (bp.auth.enabled && !moduleNames.includes('auth')) {
    issues.push({ severity: 'error', code: 'AUTH_MODULE_MISSING', path: 'modules', message: "Auth is enabled but the 'auth' backend module is not selected" });
  }
  if (bp.admin.enabled && !moduleNames.includes('crud')) {
    issues.push({ severity: 'warning', code: 'CRUD_MODULE_MISSING', path: 'modules', message: "The 'crud' module provides the admin CRUD engine and will be added automatically" });
  }
  if (bp.auth.enabled) {
    const allowed = new Set(bp.auth.roles);
    if (!allowed.has('admin')) {
      issues.push({ severity: 'error', code: 'NO_ADMIN_ROLE', path: 'auth.roles', message: "Auth roles must include 'admin' so the admin dashboard can be managed" });
    }
  }

  // ── Domain/deployment consistency ──────────────────────────────────────────
  if (bp.deployment.hostname && !bp.domain.hostname) {
    issues.push({ severity: 'warning', code: 'HOSTNAME_MISMATCH', path: 'domain.hostname', message: 'deployment.hostname is set but domain.hostname is empty; they should match' });
  }
  if (bp.domain.hostname && !/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(bp.domain.hostname.toLowerCase())) {
    issues.push({ severity: 'error', code: 'HOSTNAME_INVALID', path: 'domain.hostname', message: `'${bp.domain.hostname}' is not a valid FQDN` });
  }
  const envKeys = new Set<string>();
  for (let i = 0; i < bp.environment.length; i++) {
    const k = bp.environment[i]!.key;
    if (envKeys.has(k)) issues.push({ severity: 'error', code: 'ENV_DUPLICATE', path: `environment.${i}.key`, message: `Environment variable '${k}' is declared twice` });
    envKeys.add(k);
  }

  // ── Ambiguity questions (FR-BP-06) ─────────────────────────────────────────
  for (const hint of TYPE_HINTS[bp.project.type] ?? []) {
    issues.push({ severity: 'question', code: hint.code, path: 'modules', message: hint.message, options: hint.options });
  }
  if (bp.pages.every((p) => p.sections.length === 0)) {
    issues.push({ severity: 'warning', code: 'EMPTY_PAGES', path: 'pages', message: 'No page has any sections; the generated site will have no visible content' });
  }

  const hasErrors = issues.some((i) => i.severity === 'error');
  return { valid: !hasErrors, blueprint: bp, issues };
}

function checkRequiredProps(comp: ComponentManifest, props: Record<string, unknown>, path: string, issues: BlueprintIssue[]): void {
  for (const p of comp.props) {
    if (!p.required || p.name === 'children') continue;
    const v = props[p.name];
    if (v === undefined || v === null || v === '') {
      issues.push({ severity: 'error', code: 'MISSING_PROP', path: `${path}.${p.name}`, message: `Component '${comp.name}' requires prop '${p.name}' (${p.description})` });
    }
  }
  // Type sanity for declared enum props when given.
  for (const p of comp.props) {
    if (!(p.name in props) || p.type !== 'enum' || !p.options) continue;
    const v = String(props[p.name]);
    if (!p.options.includes(v)) {
      issues.push({ severity: 'warning', code: 'INVALID_PROP_VALUE', path: `${path}.${p.name}`, message: `Prop '${p.name}' of '${comp.name}' should be one of: ${p.options.join(', ')}`, options: p.options });
    }
  }
  // Unknown props are allowed (they are ignored), but flag obvious typos in camelCase.
  const known = new Set(comp.props.map((p) => p.name));
  for (const k of Object.keys(props)) {
    if (!known.has(k)) {
      issues.push({ severity: 'warning', code: 'UNKNOWN_PROP', path: `${path}.${k}`, message: `Prop '${k}' is not declared by '${comp.name}' and will be ignored` });
    }
  }
}

function detectModuleCycle(names: string[]): void {
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (n: string, trail: string[]) => {
    if (visited.has(n)) return;
    if (visiting.has(n)) throw new Error(`Module dependency cycle detected: ${[...trail, n].join(' -> ')}`);
    const m = MODULE_BY_NAME.get(n);
    if (!m) return;
    visiting.add(n);
    for (const d of m.dependencies) visit(d.name, [...trail, n]);
    visiting.delete(n);
    visited.add(n);
  };
  for (const n of names) visit(n, []);
}

function collectSchemaClosure(initial: string[]): string[] {
  const out = new Set<string>();
  const visit = (n: string) => {
    if (out.has(n)) return;
    out.add(n);
    const pkg = SCHEMA_BY_NAME.get(n);
    if (!pkg) return;
    for (const d of pkg.dependencies) visit(d.name);
  };
  for (const n of initial) visit(n);
  return [...out];
}

/** Normalize a loose blueprint input into a complete Blueprint: fills slug from name, defaults, merges modules/schemas closure. */
export function normalizeBlueprint(input: BlueprintInput & { project: BlueprintInput['project'] }): BlueprintInput {
  const out: BlueprintInput = { ...input, schemaVersion: BLUEPRINT_SCHEMA_VERSION };
  // slug
  out.project = { ...input.project, slug: input.project.slug || slugify(input.project.name) };
  // Modules closure (add dependency modules automatically)
  const modules = new Map<string, { name: string; version: string }>();
  for (const m of input.modules ?? []) modules.set(m.name, { name: m.name, version: m.version ?? '1' });
  const addDeps = (name: string) => {
    const mod = MODULE_BY_NAME.get(name);
    if (!mod) return;
    for (const d of mod.dependencies) {
      if (!modules.has(d.name)) {
        modules.set(d.name, { name: d.name, version: '1' });
        addDeps(d.name);
      }
    }
  };
  for (const name of [...modules.keys()]) addDeps(name);
  const moduleNames = [...modules.keys()];
  // Schema closure — modules' schemas + transitive deps
  const schemaSet = collectSchemaClosure([...(input.database?.packages ?? []), ...moduleNames.flatMap((n) => MODULE_BY_NAME.get(n)?.schemaPackages.map((s) => s.name) ?? [])]);
  out.modules = moduleNames.map((n) => modules.get(n)!);
  out.database = { ...(input.database ?? {}), engine: 'postgresql', packages: [...schemaSet], entities: input.database?.entities ?? [] };
  // `crud` is always added when admin is enabled (or defaults on)
  const adminEnabled = input.admin?.enabled !== false;
  if (adminEnabled && !moduleNames.includes('crud')) {
    out.modules = [...out.modules, { name: 'crud', version: '1' }];
  }
  return out;
}
