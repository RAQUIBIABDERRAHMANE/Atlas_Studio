import { versionSatisfies, type ModuleManifest, type AdminResourceDescriptor } from '@webfactory/shared';
import { MODULE_MANIFESTS, MODULE_BY_NAME } from './manifests.js';
import { MODULE_SOURCES } from './sources.js';

export { MODULE_MANIFESTS, MODULE_BY_NAME, MODULE_SOURCES };

export interface ModuleSearchQuery {
  query?: string;
  category?: string;
  tag?: string;
  /** Filter modules whose schema packages are compatible with this version. */
  compatibility?: string;
}

export function searchModules(q: ModuleSearchQuery = {}): ModuleManifest[] {
  const text = q.query?.trim().toLowerCase();
  return MODULE_MANIFESTS.filter((m) => {
    if (q.category && m.category !== q.category) return false;
    if (q.tag && !m.tags.includes(q.tag)) return false;
    if (q.compatibility && !versionSatisfies(q.compatibility, m.compatibility.platform)) return false;
    if (text) {
      const hay = `${m.name} ${m.title} ${m.description} ${m.tags.join(' ')} ${m.docs}`.toLowerCase();
      if (!hay.includes(text)) return false;
    }
    return true;
  });
}

export function getModule(name: string): ModuleManifest | undefined {
  return MODULE_BY_NAME.get(name);
}

export interface ResolvedModules {
  /** Dependency-first order. */
  order: ModuleManifest[];
  /** Modules whose declared dependencies/schema packages are absent or incompatible. */
  problems: Array<{ module: string; dependency: string; message: string }>;
  /** Transitive union of schema packages required by the modules, in first-seen order. */
  schemaPackages: string[];
  /** All admin resources contributed by the modules (deduplicated by resource). */
  adminResources: AdminResourceDescriptor[];
}

/** Topological resolution of backend modules. Dependencies must be present in the request or added automatically. */
export function resolveModules(names: string[]): ResolvedModules {
  const problems: ResolvedModules['problems'] = [];
  const order: ModuleManifest[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const visit = (name: string, requiredBy?: string) => {
    const pkg = MODULE_BY_NAME.get(name);
    if (!pkg) {
      problems.push({ module: requiredBy ?? name, dependency: name, message: `Unknown backend module '${name}'` });
      return;
    }
    if (visited.has(name)) return;
    if (visiting.has(name)) throw new Error(`Module dependency cycle detected at '${name}'`);
    visiting.add(name);
    for (const dep of pkg.dependencies) {
      const target = MODULE_BY_NAME.get(dep.name);
      if (!target) {
        problems.push({ module: name, dependency: dep.name, message: `'${name}' requires missing module '${dep.name}'` });
        continue;
      }
      if (!versionSatisfies(target.version, dep.range)) {
        problems.push({ module: name, dependency: dep.name, message: `'${dep.name}' ${target.version} does not satisfy ${dep.range} required by '${name}'` });
      }
      visit(dep.name, name);
    }
    visiting.delete(name);
    visited.add(name);
    order.push(pkg);
  };

  for (const n of names) visit(n);

  const schemaSet = new Set<string>();
  for (const m of order) for (const s of m.schemaPackages) schemaSet.add(s.name);
  const resourceMap = new Map<string, AdminResourceDescriptor>();
  for (const m of order) for (const r of m.adminResources) if (!resourceMap.has(r.resource)) resourceMap.set(r.resource, r);

  return { order, problems, schemaPackages: [...schemaSet], adminResources: [...resourceMap.values()] };
}

/** Validate that module sources exist for declared files. */
export function validateModuleRegistry(): string[] {
  const problems: string[] = [];
  for (const m of MODULE_MANIFESTS) {
    if (m.dependencies.some((d) => !MODULE_BY_NAME.has(d.name) && d.name !== 'crud')) {
      problems.push(`Module '${m.name}' declares unknown dependency`);
    }
    for (const f of m.files) {
      // `generic-crud.ts` is generated dynamically by the code generator from adminResources.
      if (f === 'generic-crud.ts') continue;
      if (!MODULE_SOURCES[f]) problems.push(`Module '${m.name}' file '${f}' has no source`);
    }
    if (m.schemaPackages.length === 0 && m.name !== 'crud') problems.push(`Module '${m.name}' declares no schema packages`);
  }
  return problems;
}
