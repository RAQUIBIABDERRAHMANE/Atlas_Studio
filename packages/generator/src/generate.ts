import type { Blueprint, ResolvedPlan } from '@webfactory/shared';
import { MODULE_BY_NAME, MODULE_SOURCES } from '@webfactory/registry-modules';
import { SCHEMA_BY_NAME, resolveSchemaPackages } from '@webfactory/registry-schemas';
import { COMPONENT_BY_NAME, ALL_COMPONENT_SOURCES } from '@webfactory/registry-components';
import type { WorkspaceWriter } from './files.js';
import { emitConfigFiles } from './emit/config.js';
import { emitServerRuntime } from './emit/server.js';
import { emitStylesAndLayout, emitPages } from './emit/frontend.js';
import { emitAdmin } from './emit/admin.js';

/**
 * Compile a validated blueprint + resolved plan into a complete, runnable workspace
 * (Next.js App Router + Fastify custom server + SQL migrations).
 * Deterministic: same input → identical file set (except timestamps in generated-manifest.json).
 */
export function generateWorkspace(w: WorkspaceWriter, bp: Blueprint, plan: ResolvedPlan): void {
  // 1. Project config / build files
  emitConfigFiles(w, bp, plan);

  // 2. Backend server runtime + selected module plugins
  emitServerRuntime(w, bp, plan);
  for (const mod of plan.modules) {
    const manifest = MODULE_BY_NAME.get(mod.name);
    if (!manifest || mod.name === 'crud') continue;
    let wrote = false;
    for (const file of manifest.files) {
      if (file === 'generic-crud.ts') continue; // CRUD engine lives in server/resources.ts
      const src = MODULE_SOURCES[file];
      if (src) {
        w.write(`server/modules/${mod.name}.ts`, src);
        wrote = true;
      }
    }
    if (!wrote) {
      // Module whose surface is entirely admin-resource driven (served by server/resources.ts).
      w.write(
        `server/modules/${mod.name}.ts`,
        `import type { FastifyInstance } from 'fastify';\n\n/** ${manifest.title}: endpoints are the generated admin CRUD routes for its resources (see server/resources.ts). */\nexport function register(_app: FastifyInstance): void {\n  // no dedicated public routes\n}\n`,
      );
    }
  }
  w.write('server/modules/README.md', `# Backend modules\n\n${plan.modules.map((m) => `- **${m.name}** @${m.version}`).join('\n')}\n`);

  // 3. SQL migrations from schema packages (dependency order)
  const resolvedSchemas = resolveSchemaPackages(plan.schemas.map((s) => s.name)).order;
  let idx = 0;
  for (const pkg of resolvedSchemas) {
    for (const mig of pkg.migrations) {
      idx += 1;
      const prefix = String(idx).padStart(4, '0');
      const filename = `${prefix}_${mig.id.replace(/[^a-zA-Z0-9_]+/g, '_')}.sql`;
      w.write(
        `server/migrations/${filename}`,
        `-- Migration ${mig.id} (schema package '${mig.id.split('.')[0]}') — ${mig.description}\n-- destructive: ${mig.destructive}\n${mig.sql}\n`,
      );
    }
  }
  if (idx === 0) {
    w.write('server/migrations/0000_noop.sql', '-- No schema packages selected for this website.\nSELECT 1;\n');
  }

  // 4. Component sources (transitive deps included)
  const copied = new Set<string>();
  const copyComp = (name: string) => {
    const man = COMPONENT_BY_NAME.get(name);
    if (!man || copied.has(name)) return;
    copied.add(name);
    for (const dep of man.primitives) {
      const depName = dep.split('-').map((x) => x[0]!.toUpperCase() + x.slice(1)).join('');
      if (COMPONENT_BY_NAME.has(depName)) copyComp(depName);
    }
    const src = ALL_COMPONENT_SOURCES[man.sourcePath];
    if (src) w.write(`components/registry/${man.sourcePath}`, `// ${man.title} — ${man.description}\n${src}`);
  };
  for (const c of plan.components) copyComp(c.name);

  // 5. Pages, layout, styles, auth provider
  emitStylesAndLayout(w, bp, plan);
  emitPages(w, bp, plan);

  // 6. Admin dashboard
  emitAdmin(w, bp, plan);

  // 7. Normalize relative imports: Next.js/Turbopack does not resolve `./x.js` to `./x.ts`,
  //    while both tsx and Next resolve extensionless relative imports. Strip `.js` on relative imports.
  for (const [file, content] of [...w.files.entries()]) {
    if (!/\.(ts|tsx)$/.test(file) || file.startsWith('components/registry/')) continue;
    const fixed = content.replace(/(from\s+['"])(\.{1,2}\/[^'"]+)\.js(['"])/g, '$1$2$3');
    if (fixed !== content) w.write(file, fixed);
  }
}
