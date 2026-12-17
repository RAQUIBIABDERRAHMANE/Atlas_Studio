import type { ComponentManifest, ComponentCategory } from '@webfactory/shared';
import { COMPONENT_MANIFESTS, COMPONENT_BY_NAME } from './manifests.js';
import { COMPONENT_SOURCES } from './sources.js';
import { COMPONENT_SOURCES_2 } from './sources2.js';
import { COMPONENT_SOURCES_3 } from './sources2b.js';

export const ALL_COMPONENT_SOURCES: Record<string, string> = {
  ...COMPONENT_SOURCES,
  ...COMPONENT_SOURCES_2,
  ...COMPONENT_SOURCES_3,
};

export {
  COMPONENT_MANIFESTS,
  COMPONENT_BY_NAME,
  type ComponentManifest,
  type ComponentCategory,
};

export interface ComponentSearchQuery {
  category?: ComponentCategory | string;
  query?: string;
  tag?: string;
}

export function searchComponents(q: ComponentSearchQuery = {}): ComponentManifest[] {
  const text = q.query?.trim().toLowerCase();
  const category = q.category?.trim().toLowerCase();
  const tag = q.tag?.trim().toLowerCase();
  return COMPONENT_MANIFESTS.filter((c) => {
    if (category && c.category !== category) return false;
    if (tag && !c.tags.includes(tag)) return false;
    if (text) {
      const hay = `${c.name} ${c.title} ${c.description} ${c.category} ${c.tags.join(' ')}`.toLowerCase();
      if (!hay.includes(text)) return false;
    }
    return true;
  });
}

export function getComponent(name: string): ComponentManifest | undefined {
  return COMPONENT_BY_NAME.get(name);
}

/** Source file name for a component (e.g. `Button` → `button.tsx`). */
export function componentSourceFile(name: string): string | undefined {
  const manifest = COMPONENT_BY_NAME.get(name);
  return manifest?.sourcePath;
}

export function getComponentSource(name: string): string | undefined {
  const file = componentSourceFile(name);
  return file ? ALL_COMPONENT_SOURCES[file] : undefined;
}

/** Which registry components a given registry component depends on (for transitive copy). */
export function componentDependencies(name: string): string[] {
  const m = COMPONENT_BY_NAME.get(name);
  if (!m) return [];
  return m.primitives
    .map((p) => p.split('-').map((s) => s[0]!.toUpperCase() + s.slice(1)).join(''))
    .filter((n) => COMPONENT_BY_NAME.has(n) && n !== name);
}

/** Validate that manifest + sources agree (used by tests and registry self-check). */
export function validateComponentRegistry(): string[] {
  const problems: string[] = [];
  for (const m of COMPONENT_MANIFESTS) {
    if (!ALL_COMPONENT_SOURCES[m.sourcePath]) problems.push(`Component '${m.name}' has no source file '${m.sourcePath}'`);
    if (m.props.length === 0) problems.push(`Component '${m.name}' declares no props`);
    if (m.accessibility.length === 0) problems.push(`Component '${m.name}' lacks accessibility notes`);
    if (!m.docs) problems.push(`Component '${m.name}' lacks docs`);
  }
  for (const file of Object.keys(ALL_COMPONENT_SOURCES)) {
    if (!COMPONENT_MANIFESTS.some((m) => m.sourcePath === file)) problems.push(`Source file '${file}' has no manifest entry`);
  }
  return problems;
}
