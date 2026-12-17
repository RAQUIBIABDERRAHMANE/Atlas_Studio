import type { Blueprint, BlueprintInput } from '@webfactory/shared';
import { normalizeBlueprint, validateBlueprint } from './validate.js';
import { resolveBlueprint } from './resolve.js';

export * from './validate.js';
export * from './resolve.js';
export * from './templates.js';

/**
 * Produce a validated, normalized blueprint from a loose input, or throw a structured list of issues.
 */
export function createBlueprint(input: BlueprintInput): { blueprint: Blueprint; issues: import('@webfactory/shared').BlueprintIssue[] } {
  const normalized = normalizeBlueprint(input);
  const result = validateBlueprint(normalized);
  if (!result.valid || !result.blueprint) {
    const err = new Error(`Blueprint validation failed: ${result.issues.filter((i) => i.severity === 'error').map((i) => i.message).join('; ')}`);
    (err as Error & { issues?: unknown }).issues = result.issues;
    throw err;
  }
  return { blueprint: result.blueprint, issues: result.issues };
}

/** Merge a partial patch onto an existing blueprint (shallow per top-level key; pages/components/modules arrays replaced when given). */
export function patchBlueprint(base: Blueprint, patch: Partial<BlueprintInput>): BlueprintInput {
  return {
    ...base,
    ...patch,
    project: { ...base.project, ...(patch.project ?? {}) },
    design: { ...base.design, ...(patch.design ?? {}) },
    database: { ...base.database, ...(patch.database ?? {}) },
    auth: { ...base.auth, ...(patch.auth ?? {}) },
    admin: { ...base.admin, ...(patch.admin ?? {}) },
    deployment: { ...base.deployment, ...(patch.deployment ?? {}) },
    domain: { ...base.domain, ...(patch.domain ?? {}) },
    pages: patch.pages ?? base.pages,
  } as BlueprintInput;
}

/** Human-readable diff summary between two blueprint versions. */
export function diffBlueprints(a: Blueprint, b: Blueprint): string[] {
  const changes: string[] = [];
  if (JSON.stringify(a.project) !== JSON.stringify(b.project)) changes.push('project metadata changed');
  if (JSON.stringify(a.design) !== JSON.stringify(b.design)) changes.push('design system changed');
  if (a.pages.length !== b.pages.length) changes.push(`pages: ${a.pages.length} → ${b.pages.length}`);
  else a.pages.forEach((p, i) => {
    const q = b.pages[i]!;
    if (p.path !== q.path) changes.push(`page ${i} path: ${p.path} → ${q.path}`);
    if (p.sections.length !== q.sections.length) changes.push(`page ${p.path} sections: ${p.sections.length} → ${q.sections.length}`);
    else p.sections.forEach((s, j) => {
      if (s.component !== q.sections[j]!.component) changes.push(`page ${p.path} section ${j}: ${s.component} → ${q.sections[j]!.component}`);
    });
  });
  const ma = new Set(a.modules.map((m) => m.name));
  const mb = new Set(b.modules.map((m) => m.name));
  const added = [...mb].filter((m) => !ma.has(m));
  const removed = [...ma].filter((m) => !mb.has(m));
  if (added.length) changes.push(`modules added: ${added.join(', ')}`);
  if (removed.length) changes.push(`modules removed: ${removed.join(', ')}`);
  if (JSON.stringify(a.auth) !== JSON.stringify(b.auth)) changes.push('auth settings changed');
  if (JSON.stringify(a.domain) !== JSON.stringify(b.domain)) changes.push('domain settings changed');
  if (JSON.stringify(a.deployment) !== JSON.stringify(b.deployment)) changes.push('deployment settings changed');
  return changes.length ? changes : ['no changes'];
}

export { resolveBlueprint, validateBlueprint };
