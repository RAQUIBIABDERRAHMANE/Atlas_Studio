/**
 * Registry package manifest formats (PRD FR-FE-03, FR-BE-01, FR-DB-01, FR-TM-02).
 * Manifests are data-only; implementation sources live beside them.
 */

export type RegistryPackageKind = 'component' | 'module' | 'schema' | 'template';

export interface PackageCompatibility {
  /** Platform engine range the package was built for. */
  platform: string;
  /** Canonical frontend stack expected (informational). */
  frontend?: 'nextjs' | 'any';
  /** Database engine the package targets. */
  database?: 'postgresql';
}

export interface ComponentProp {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'array' | 'object' | 'enum' | 'node';
  required?: boolean;
  default?: unknown;
  description: string;
  /** For enum types. */
  options?: string[];
}

export type ComponentCategory =
  | 'layout'
  | 'navigation'
  | 'actions'
  | 'content'
  | 'forms'
  | 'marketing'
  | 'business';

export interface ComponentManifest {
  kind: 'component';
  name: string;
  version: string;
  title: string;
  category: ComponentCategory;
  description: string;
  /** Relative to the registry package root. */
  sourcePath: string;
  /** Human-readable props interface summary (mirrors the TypeScript interface in source). */
  props: ComponentProp[];
  variants: Array<{ name: string; description: string }>;
  /** Shadcn-style primitives required by this component when copied into a generated site. */
  primitives: string[];
  responsive: string;
  accessibility: string[];
  docs: string;
  example?: string;
  tags: string[];
  compatibility: PackageCompatibility;
}

export type ModuleCategory =
  | 'identity'
  | 'content'
  | 'commerce'
  | 'operations'
  | 'data'
  | 'communication';

export interface ModuleApiRoute {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  description: string;
  auth: 'public' | 'authenticated' | 'admin';
  permission?: string;
}

export interface AdminFieldDescriptor {
  name: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'boolean' | 'select' | 'date' | 'datetime' | 'reference';
  required?: boolean;
  options?: string[];
  /** For `reference` fields: the referenced resource. */
  reference?: string;
  placeholder?: string;
}

export interface AdminColumnDescriptor {
  name: string;
  label: string;
  type: 'text' | 'number' | 'boolean' | 'date' | 'datetime' | 'badge' | 'money';
}

export interface AdminResourceDescriptor {
  /** URL segment under the admin path, e.g. `reservations`. */
  resource: string;
  /** Alternate URL segment accepted by the route. */
  alias?: string;
  label: string;
  labelSingular: string;
  /** Primary database table backing this resource. */
  table: string;
  /** Module that owns the resource. */
  module: string;
  columns: AdminColumnDescriptor[];
  fields: AdminFieldDescriptor[];
  searchFields: string[];
  filterFields: Array<{ name: string; label: string; options?: string[] }>;
  defaultSort: { field: string; order: 'asc' | 'desc' };
  /** Permission required to list/read. */
  readPermission: string;
  /** Permission required to create/update/delete. */
  writePermission: string;
  stats?: Array<{ key: string; label: string; kind: 'count' | 'countWhere' | 'sum'; field?: string; where?: Record<string, string>; filterField?: string }>;
}

export interface ModuleManifest {
  kind: 'module';
  name: string;
  version: string;
  title: string;
  category: ModuleCategory;
  description: string;
  /** Other backend modules this module depends on (name@semver-range). */
  dependencies: Array<{ name: string; range: string }>;
  /** Schema packages this module requires (name@range). */
  schemaPackages: Array<{ name: string; range: string }>;
  permissions: string[];
  routes: ModuleApiRoute[];
  adminResources: AdminResourceDescriptor[];
  /** Source files the generator copies into the site (`_modules/<name>/…`). */
  files: string[];
  docs: string;
  tags: string[];
  compatibility: PackageCompatibility;
}

export interface EntityField {
  name: string;
  /** SQL type (PostgreSQL). */
  type: string;
  nullable?: boolean;
  default?: string;
  unique?: boolean;
  primaryKey?: boolean;
  references?: { table: string; column: string; onDelete?: 'CASCADE' | 'SET NULL' | 'RESTRICT' };
  enum?: string[];
}

export interface EntityIndex {
  name: string;
  columns: string[];
  unique?: boolean;
}

export interface EntityDefinition {
  name: string;
  table: string;
  description: string;
  fields: EntityField[];
  indexes?: EntityIndex[];
  constraints?: string[];
}

export interface SchemaManifest {
  kind: 'schema';
  name: string;
  version: string;
  title: string;
  description: string;
  /** Schema packages that must be installed before this one. */
  dependencies: Array<{ name: string; range: string }>;
  entities: EntityDefinition[];
  /** Ordered migration SQL steps. `destructive: true` requires explicit approval. */
  migrations: Array<{ id: string; description: string; sql: string; destructive: boolean }>;
  docs: string;
  compatibility: PackageCompatibility;
}

export interface TemplateManifest {
  kind: 'template';
  id: string;
  version: string;
  title: string;
  category: string;
  style: string;
  tags: string[];
  description: string;
  /** Documentation for Atlas and operators. */
  docs: string;
  /** Preview metadata rendered in the marketplace (no fake images — real palette info). */
  preview: { palette: string[]; typography: string; highlights: string[] };
  /** Blueprint defaults overlaid onto a new website blueprint. */
  blueprint: Record<string, unknown>;
  compatibility: PackageCompatibility;
}

export type AnyManifest = ComponentManifest | ModuleManifest | SchemaManifest | TemplateManifest;

/** Semver-lite range matching used by the dependency resolver (`^1.0.0`, `1`, `1.x`, `*`). */
export function versionSatisfies(version: string, range: string): boolean {
  const r = range.trim();
  if (r === '*' || r === '' || r === 'latest') return true;
  const v = version.trim().replace(/^v/, '');
  const vParts = v.split('.').map((p) => Number.parseInt(p, 10));
  if (r.startsWith('^') || r.startsWith('~')) {
    const min = r.slice(1).split('.').map((p) => Number.parseInt(p, 10));
    const major = min[0] ?? 0;
    if ((vParts[0] ?? 0) !== major) return false;
    if (vParts[0]! > major) return true;
    if ((vParts[1] ?? 0) !== (min[1] ?? 0)) return (vParts[1] ?? 0) > (min[1] ?? 0);
    return (vParts[2] ?? 0) >= (min[2] ?? 0);
  }
  const parts = r.split('.');
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (p === 'x' || p === '*') return true;
    if ((vParts[i] ?? 0) !== Number.parseInt(p, 10)) return false;
  }
  return true;
}
