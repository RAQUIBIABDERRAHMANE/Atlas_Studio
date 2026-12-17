import { versionSatisfies, type SchemaManifest } from '@webfactory/shared';
import { SCHEMA_PACKAGES, SCHEMA_BY_NAME } from './manifests.js';

export interface SchemaSearchQuery {
  query?: string;
  module?: string;
  entity?: string;
}

/** Search schema packages by text, module dependency, or entity name. */
export function searchSchemas(q: SchemaSearchQuery = {}): SchemaManifest[] {
  const text = q.query?.trim().toLowerCase();
  return SCHEMA_PACKAGES.filter((s) => {
    if (q.module && !s.dependencies.some((d) => d.name === q.module)) {
      // `module` filter: packages whose name or docs mention the module
      const hay = `${s.name} ${s.title} ${s.description} ${s.docs}`.toLowerCase();
      if (!hay.includes(q.module.toLowerCase())) return false;
    }
    if (q.entity && !s.entities.some((e) => e.name.toLowerCase() === q.entity!.toLowerCase() || e.table === q.entity)) return false;
    if (text) {
      const hay = `${s.name} ${s.title} ${s.description} ${s.docs} ${s.entities.map((e) => `${e.name} ${e.table}`).join(' ')}`.toLowerCase();
      if (!hay.includes(text)) return false;
    }
    return true;
  });
}

export function getSchema(name: string): SchemaManifest | undefined {
  return SCHEMA_BY_NAME.get(name);
}

/**
 * Resolve a set of schema package names into topological order (dependencies first).
 * Throws on unknown packages or incompatible versions.
 */
export function resolveSchemaPackages(names: string[]): { order: SchemaManifest[]; missing: string[] } {
  const order: SchemaManifest[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const missing: string[] = [];

  const visit = (name: string) => {
    if (visited.has(name)) return;
    if (visiting.has(name)) throw new Error(`Schema dependency cycle detected at '${name}'`);
    const pkg = SCHEMA_BY_NAME.get(name);
    if (!pkg) {
      missing.push(name);
      return;
    }
    visiting.add(name);
    for (const dep of pkg.dependencies) {
      const target = SCHEMA_BY_NAME.get(dep.name);
      if (!target) {
        missing.push(dep.name);
        continue;
      }
      if (!versionSatisfies(target.version, dep.range)) {
        throw new Error(`Schema package '${dep.name}' version ${target.version} does not satisfy ${dep.range} required by '${name}'`);
      }
      visit(dep.name);
    }
    visiting.delete(name);
    visited.add(name);
    order.push(pkg);
  };

  for (const n of names) visit(n);
  return { order, missing };
}
