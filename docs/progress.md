# Implementation progress

Last updated: 2026-12-17

## Current phase

**Phase 8 — Integration and hardening: complete for everything that does not require external credentials.** The system is implemented end-to-end and demonstrated locally (MCP → generate → preview → Docker deploy → verified working site → publish approval gate). Live Cloudflare publishing and deployment to the Linux host remain blocked on credentials/host access (see *Pending* and *Blockers*).

## Completed phases

- **Phase 0** — Environment analysis, PRD read in full (`OpenBot_WebFactory_PRD.pdf`, 17 pages), decisions confirmed (Linux host, remotely-managed Cloudflare tunnel via API, deterministic codegen + pluggable AI, Dockerised Postgres).
- **Phase 1** — Monorepo, shared types/RBAC/Zod blueprint schema, platform PostgreSQL migrations + repositories + seed, auth (scrypt + hashed sessions + API tokens), Fastify management API, MCP server (34 tools, stdio + streamable HTTP), operation tracking with events, audit.
- **Phase 2** — Blueprint engine (validate, resolve, version/diff, template overlay), 31-component registry, 9 backend modules, 8 schema packages, 9 templates across all required categories, dependency resolution.
- **Phase 3** — Generator (Next.js App Router + Fastify custom server + SQL migrations + admin dashboard + Dockerfile + README), deterministic AI provider + optional HTTP provider, generation pipeline with real stages and per-site DB provisioning/migrations.
- **Phase 4** — Live preview: build (local/Docker), allocated port, health check, protected gateway (HMAC token + expiry), preview base-path support, cleanup/expiry, dashboard builder workspace with viewport controls and real pipeline timeline.
- **Phase 5** — Transactional persistent port allocator (3000–4000, reserved list editable, revalidation, exhaustion error), Docker manager with hardening flags, deploy/restart/stop/rollback/delete, rollback-safe failure handling, verified with a real container.
- **Phase 6** — Cloudflare API client + publisher (remote tunnel ingress + DNS CNAME, approval flow, unpublish, reconcile, sanitized errors) verified against a mock; live publish blocked on credentials.
- **Phase 7** — Module-driven admin dashboard generator (overview, list/search/filter/sort/pagination, detail, create/edit, loading/empty/error, role-aware), template marketplace (search/categories/tags/preview metadata/version pinning/use).
- **Phase 8** — MCP end-to-end demo (22 checks), vitest suite (81 tests), secret redaction, audit, recovery/cleanup, documentation, production compose, OpenBot MCP example.

## Implemented features (mapped to the brief)

| Feature | Status | Where |
| --- | --- | --- |
| 1 MCP server (typed tools, async ops, auth) | ✅ 34 tools, stdio + HTTP | `apps/mcp-server`, `docs/mcp-tools.md` |
| 2 Blueprint engine (schema, validation, versioning, resolution) | ✅ | `packages/blueprint`, `packages/shared/src/blueprint.ts` |
| 3 Component registry (31) | ✅ manifests + real TSX | `packages/registry-components` |
| 4 Backend module registry (9) | ✅ manifests + Fastify sources | `packages/registry-modules` |
| 5 Database schema registry (8) | ✅ SQL packages + migrations | `packages/registry-schemas` |
| 6 Docker deployment manager | ✅ build/run/stop/start/restart/rm/inspect/logs + hardening | `packages/core/src/docker.ts`, `pipeline.ts` |
| 7 Automatic port allocation | ✅ persistent, concurrency-safe | `packages/core/src/ports.ts` |
| 8 Cloudflare publishing | ✅ code + mock-tested; ⛔ live creds | `packages/core/src/cloudflare.ts` |
| 9 Live preview | ✅ build → gateway → viewports → expiry | `pipeline.ts`, `apps/api` gateway, `apps/web/components/builder.tsx` |
| 10 Auth & RBAC | ✅ platform + generated sites | `packages/auth`, `packages/shared/src/rbac.ts` |
| 11 Admin dashboard generator | ✅ | `packages/generator/src/emit/admin.ts` |
| 12 Template marketplace | ✅ 9 templates | `packages/blueprint/src/templates.ts`, `apps/web/app/(app)/templates` |

## Tests executed (latest run)

- `npm test` → **6 files, 81 tests passed** (shared 12, blueprint 15, generator 15, cloudflare+AI 19, core integration 8, MCP contract 9 — counts approximate per file).
- `npm run typecheck` → clean (packages, api, mcp-server); `apps/web` `tsc --noEmit` → clean; `apps/web` `next build` → 14 routes.
- Generated restaurant site: `tsc --noEmit` → clean; `next build` → routes `/`, `/login`, `/admin` + 5 resources × (list, new, detail, edit).
- `npm run e2e:demo` → **22/22 checks passed** (website `web_01ma2d4jvamk5jpe00xzcc7h94`, port 3001):
  website_create (restaurant-premium) → validate → generate (rev 1, 18 components, 5 modules) → preview (gateway 200, /api 200, forged token 401) → Docker deploy healthy → site renders → register (admin) / login / session → admin menu CRUD → public menu → reservation 201 → invalid 422 → admin lists reservation → admin 401 without auth → site DB tables present → reservation row in site DB → publish → awaiting_approval (public_url null).
- Manual checks: delete lifecycle (container, port reservation, route, DB dropped), container hardening via `docker inspect` (User=app, ReadOnly, CapDrop=ALL, Memory 512MB, NanoCpus 0.5, Pids 128, no mounts, no docker socket), publish approve without Cloudflare config → `CLOUDFLARE_ERROR` with sanitized message.

## Pending features

- **Live Cloudflare publish**: needs `CF_API_TOKEN`, `CF_ACCOUNT_ID`, `CF_TUNNEL_ID`, `CF_ZONE_ID` (+ `CF_BASE_DOMAINS`) on the host. Then `E2E_APPROVE_PUBLISH=true npm run e2e:demo` or dashboard Approve → verify `https://atlas-restaurant.<domain>/api/health`.
- **Deployment to the Linux host**: compose file + docs are ready; needs host access and `.env`.
- **Playwright browser E2E** for the dashboard UI (dashboard pages and preview were verified over HTTP; no browser automation was run here).
- **Docker-mode preview** (`PREVIEW_MODE=docker`) was not re-run after the preview base-path change (local mode verified end to end; Docker preview image builds the same workspace with `NEXT_BASE_PATH` build args).
- **Destructive migration approval UI**: manifests carry `destructive` flags and the pipeline refuses silent destructive runs by policy, but no current package has a destructive migration and there is no dedicated approval dialog yet.

## Known issues / notes

- `npm run web` dev requires the API on `:4100`; production compose builds the dashboard.
- The platform `settings['site.db.credentials']` stores site DB passwords server-side (single-host control plane); move to a KMS/secret manager for multi-tenant hardening.
- Preview cookies from a previewed site share the platform origin cookie jar (different cookie name; benign on localhost). Documented in `docs/security.md`.
- Docker Desktop on the dev PC must be running for deploys; `docker compose up -d postgres` creates network `webfactory` with alias `postgres`.
- The production compose baseline runs `npm install` at start; bake dependencies into an image for production (noted in `docs/deployment.md`).

## Blockers (external)

1. **Cloudflare credentials** — not available on the dev machine; integration implemented and mock-tested.
2. **Linux server access** — not available in this session; deployment artifacts and instructions are complete.
3. **OpenBot/Atlas** is not installed on this machine; connection example and stdio/HTTP transports are provided; the MCP server was exercised with the official MCP SDK client in place of Atlas.

## Next actions

1. On the Linux host: fill `.env` (secrets, Cloudflare credentials, `CF_BASE_DOMAINS`), `docker compose -f docker-compose.prod.yml up -d --build`.
2. Create an API token in the dashboard; add the `openbot-webfactory` server to OpenBot's MCP config (`openbot-mcp.example.json`).
3. Run `E2E_APPROVE_PUBLISH=true npm run e2e:demo`; confirm the public hostname reaches the site through the tunnel and the admin dashboard works in a browser.
4. Optional: add Playwright tests for the dashboard builder workspace; add a destructive-migration approval dialog; move site DB secrets to a secret manager.
