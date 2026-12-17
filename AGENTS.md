# AGENTS.md — working in OpenBot WebFactory

Guidance for coding agents and developers changing this repository.

## What this is

A self-hosted control plane that turns a natural-language request into a deployed, isolated, full-stack website (Next.js + Fastify + PostgreSQL), driven by OpenBot/Atlas through MCP. See `README.md` and `docs/architecture.md`.

## Ground rules

1. **Strict TypeScript.** `npm run typecheck` must pass (`tsconfig.build.json` covers packages + api + mcp-server; `apps/web` has its own tsconfig).
2. **No secrets in code, generated sites, logs or tool responses.** Use `redact`/`redactString` from `@webfactory/shared`. Generated sites get only their own `DATABASE_URL` + `SESSION_SECRET`.
3. **Never trust inputs.** Validate with Zod at API/MCP boundaries; parameterize all SQL; identifiers in generated CRUD come only from static descriptors.
4. **Every long-running action is an Operation** with real stage events (`operationsService.advance/succeed/fail`). Don't fake progress.
5. **RBAC server-side.** API routes call `req.requirePerm(perm, websiteId?)`; MCP tools call `requirePerm`. Never rely on UI gating.
6. **Registries are data + sources.** Manifests in `manifests.ts`, sources in `sources*.ts`; keep them in sync (`validateComponentRegistry`, `validateModuleRegistry` run in tests).
7. **Generated code is the product.** After generator changes: regenerate a workspace, `tsc --noEmit`, `next build`, and run `npm run e2e:demo` when possible.
8. **Migrations:** add a new `packages/db/migrations/NNNN_*.sql`; never edit an applied one. Generated-site SQL lives in `packages/registry-schemas`.
9. **Docs travel with code:** update `docs/progress.md` (and the relevant doc) after each meaningful milestone.

## Layout cheat-sheet

| Need to change… | Where |
| --- | --- |
| Blueprint fields/validation | `packages/shared/src/blueprint.ts`, `packages/blueprint/src/{validate,resolve}.ts` |
| Templates | `packages/blueprint/src/templates.ts` |
| Components | `packages/registry-components/src/{manifests,sources,sources2,sources2b}.ts` |
| Backend modules | `packages/registry-modules/src/{manifests,sources}.ts` |
| Schema packages | `packages/registry-schemas/src/manifests.ts` |
| Generated site files | `packages/generator/src/emit/{config,server,frontend,admin}.ts` |
| Pipeline (generate/preview/deploy/lifecycle) | `packages/core/src/pipeline.ts` |
| Ports / site DB | `packages/core/src/ports.ts` |
| Docker | `packages/core/src/docker.ts` |
| Cloudflare | `packages/core/src/cloudflare.ts` |
| AI provider | `packages/core/src/ai.ts` |
| HTTP API | `apps/api/src/app.ts` |
| MCP tools | `apps/mcp-server/src/server.ts` (+ `index.ts` stdio, `http.ts` HTTP) |
| Dashboard | `apps/web/app/(app)/**`, `apps/web/components/**` |
| Platform DB | `packages/db/migrations`, `packages/db/src/repos/*` |

## Common commands

```bash
docker compose up -d postgres
npm run db:migrate && npm run db:seed
npm run api        # :4100
npm run web        # :4000 (proxies /api and /preview to :4100)
npm run mcp        # stdio MCP
npm test && npm run typecheck
npm run e2e:demo
```

Dev on Windows: keep `PREVIEW_MODE=local` (runs the generated server with `tsx`); on the Linux host use `PREVIEW_MODE=docker`. `DOCKER_NETWORK=webfactory` must exist with a `postgres` alias to the platform DB container for deploys.

## Gotchas learned the hard way

- Generated sites use **relative imports without `.js`** (Next/Turbopack won't map `./x.js` → `./x.ts`); the generator strips `.js` from emitted TS files.
- `pg` returns `DATE` as a local-midnight `Date`; generated `server/db.ts` pins `pg.types.setTypeParser(1082, v => v)` so dates stay `YYYY-MM-DD`.
- Preview builds are served under `/preview/<id>/<token>`: the site is built with `NEXT_BASE_PATH` (Next `assetPrefix`) + `NEXT_DIST_DIR=.next-preview`, and generated code uses `withBase()` (`lib/base.ts`) for links and fetches. The gateway strips the prefix before proxying.
- `operations.website_id` is `ON DELETE SET NULL` (migration 0002) so the destroy operation survives deleting its website.
- `blueprint_versions`/`revisions` inserts use `WHERE website_id = $2` (params `[id, websiteId, …]`).
- `CREATE ROLE … PASSWORD` is DDL: interpolate a quoted literal, not a bind parameter.
- The generated admin `users` resource and the platform's own users are separate (site DB vs platform DB).

## Testing expectations

- Unit tests for pure logic; real-Postgres integration tests for allocator/DB/operations/MCP (they use a dedicated port range and clean up).
- Any change to ports, RBAC, Cloudflare, generator output or MCP tools needs a test that would fail without it.
