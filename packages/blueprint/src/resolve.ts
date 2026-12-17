import type { Blueprint, ResolvedPlan, BlueprintIssue } from '@webfactory/shared';
import { COMPONENT_BY_NAME } from '@webfactory/registry-components';
import { resolveModules, MODULE_BY_NAME } from '@webfactory/registry-modules';
import { resolveSchemaPackages, SCHEMA_BY_NAME } from '@webfactory/registry-schemas';

/**
 * Turn a validated blueprint into a concrete ResolvedPlan:
 * - modules in dependency-first order (+ implicit `crud` when admin is enabled)
 * - schema packages in dependency-first order (modules' packages + blueprint packages)
 * - components used by sections (+ global refs) with pinned versions
 * - admin resources derived from modules, ordered/overridden by blueprint admin config
 * - migration plans with destructive flags
 */
export function resolveBlueprint(bp: Blueprint): ResolvedPlan {
  const warnings: BlueprintIssue[] = [];

  // Modules: blueprint modules + implicit crud when admin enabled.
  const moduleNames = new Set<string>(bp.modules.map((m) => m.name));
  if (bp.admin.enabled) moduleNames.add('crud');
  const resolvedModules = resolveModules([...moduleNames]);
  for (const p of resolvedModules.problems) warnings.push({ severity: 'error', code: 'MODULE_RESOLUTION', path: 'modules', message: p.message });

  // Components actually used.
  const componentSet = new Map<string, { name: string; version: string; category: string }>();
  const addComp = (name: string, version: string) => {
    const m = COMPONENT_BY_NAME.get(name);
    if (!m) return;
    if (!componentSet.has(name)) componentSet.set(name, { name, version, category: m.category });
  };
  for (const ref of bp.components) addComp(ref.name, ref.version);
  for (const page of bp.pages) for (const s of page.sections) {
    addComp(s.component, '1');
    // transitive dependencies of components (e.g. product-grid → product-card → card)
    const man = COMPONENT_BY_NAME.get(s.component);
    for (const dep of man?.primitives ?? []) {
      const depName = dep.split('-').map((x) => x[0]!.toUpperCase() + x.slice(1)).join('');
      if (COMPONENT_BY_NAME.has(depName)) addComp(depName, '1');
    }
  }
  // Layout chrome: every site with sections gets a Navbar and Footer unless the blueprint already opts out.
  const hasSections = bp.pages.some((p) => p.sections.length > 0);
  if (hasSections) {
    addComp('Navbar', '1');
    addComp('Footer', '1');
  }

  // Schemas: blueprint packages ∪ module packages, dependency-first.
  const schemaInput = new Set<string>([...bp.database.packages, ...resolvedModules.schemaPackages]);
  const resolvedSchemas = resolveSchemaPackages([...schemaInput]);
  for (const missing of resolvedSchemas.missing) {
    warnings.push({ severity: 'error', code: 'SCHEMA_MISSING', path: 'database.packages', message: `Schema package '${missing}' is not available` });
  }

  const modules = resolvedModules.order.map((m) => ({ name: m.name, version: m.version }));
  const schemas = resolvedSchemas.order.map((s) => ({ name: s.name, version: s.version }));

  // Admin resources (only when the admin dashboard is enabled)
  const adminOverrides = new Map(bp.admin.resources.map((r) => [r.resource, r]));
  const adminResources = bp.admin.enabled ? resolvedModules.adminResources
    .map((r) => {
      const o = adminOverrides.get(r.resource);
      return {
        resource: r.resource,
        label: o?.label ?? r.label,
        module: r.module,
        order: o?.order ?? 100,
        visible: o ? o.visible : true,
        listed: o?.listed ?? true,
        alias: r.alias,
      };
    })
    .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label)) : [];

  // Entities
  const entities = resolvedSchemas.order.flatMap((s) =>
    s.entities.map((e) => ({ name: e.name, package: s.name, fields: e.fields.map((f) => f.name) })),
  );

  // Migrations (dedup by id, preserve order)
  const seenMig = new Set<string>();
  const migrations: ResolvedPlan['migrations'] = [];
  for (const s of resolvedSchemas.order) {
    for (const m of s.migrations) {
      if (seenMig.has(m.id)) continue;
      seenMig.add(m.id);
      migrations.push({ id: m.id, package: s.name, sql: m.sql, destructive: m.destructive });
    }
  }

  return {
    blueprintSlug: bp.project.slug,
    websiteType: bp.project.type,
    modules,
    schemas,
    components: [...componentSet.values()],
    adminResources: adminResources.map(({ alias: _alias, ...rest }) => rest),
    entities,
    migrations,
    warnings,
  };
}

/** Build a deterministic lock list for a resolved plan (pinned versions + integrity hash placeholder). */
export function packageLockFromPlan(plan: ResolvedPlan): Array<{ name: string; kind: string; version: string }> {
  const lock: Array<{ name: string; kind: string; version: string }> = [];
  for (const c of plan.components) lock.push({ kind: 'component', name: c.name, version: c.version });
  for (const m of plan.modules) lock.push({ kind: 'module', name: m.name, version: m.version });
  for (const s of plan.schemas) lock.push({ kind: 'schema', name: s.name, version: s.version });
  return lock;
}

/** Validate a version-satisfying helper re-exported for convenience. */
export function moduleExists(name: string): boolean {
  return MODULE_BY_NAME.has(name);
}
export function schemaExists(name: string): boolean {
  return SCHEMA_BY_NAME.has(name);
}
