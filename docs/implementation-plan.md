# Implementation plan

Phases below follow the PRD roadmap (PRD §11) mapped to this repository. Status is kept in sync with `docs/progress.md`.

## Phase 0 — Repository and environment analysis
- Inspected the workspace (greenfield), read the PRD in full, extracted requirements.
- Confirmed environment: Node 26, npm 12, Docker Desktop, Python 3.14; no OpenBot install locally; no `~/.cloudflared` (tunnel is remotely managed).
- Decisions confirmed with the user: Linux deploy host, remotely-managed Cloudflare tunnel via API, deterministic codegen + pluggable AI provider, Dockerised PostgreSQL on the deploy host.

## Phase 1 — Architecture and foundation
- Monorepo (npm workspaces): `packages/*`, `apps/*`; TypeScript strict.
- Platform DB (PostgreSQL): `packages/db` migrations + repositories; seeded platform owner; default settings.
- Auth & RBAC: `packages/auth` (scrypt passwords, hashed session cookies, API tokens) + role→permission matrix in `packages/shared`.
- Management API (`apps/api`): Fastify with cookie/Bearer auth, per-route permission checks, operations, audit.
- MCP server (`apps/mcp-server`): stdio + streamable HTTP, 34 typed tools, structured envelopes, idempotency keys.
- Registry package format, operation tracking with append-only events.

## Phase 2 — Blueprint and registries
- Blueprint schema (Zod) + validation + dependency resolution + versioning/diff + template overlay.
- Component registry (31), backend module registry (9), schema registry (8), template registry (9 categories).
- Registry self-validation tests (manifest ↔ source parity, template blueprints resolve cleanly).

## Phase 3 — Website generation
- `packages/generator`: blueprint → Next.js + Fastify workspace (pages, API routes, admin dashboard, SQL migrations, Dockerfile, README, manifest).
- Deterministic AI provider + optional HTTP provider.
- Generation pipeline with real operation stages; per-site DB provisioning + migrations applied.
- Generated restaurant site typechecks (`tsc --noEmit`), builds (`next build`), runs, and passes functional checks.

## Phase 4 — Live preview
- Preview service: build (local `tsx` mode for dev / Docker mode for production), port allocation, start, health check, protected gateway with HMAC token + expiry, cleanup loop, expiry.
- Dashboard builder workspace: pipeline timeline with real stages, preview iframe with desktop/tablet/mobile viewports, reload, stop.
- Preview base-path support (`NEXT_BASE_PATH` asset prefix, `lib/base.ts` `withBase`) so previews are fully usable behind the gateway.

## Phase 5 — Docker deployment and port allocation
- Persistent transactional port allocator (advisory lock, reserved list editable, revalidation, release on confirmed teardown, clear exhaustion error).
- Docker manager (execFile, hardening flags, healthcheck, logs, inspect, stop/start/restart/rm).
- Deploy flow: build image → allocate port → revalidate → run → health check → activate; rollback/restart/stop/delete; failure cleanup.
- Verified with a real container (healthy, non-root, read-only rootfs, cap-drop ALL, limits, no docker socket).

## Phase 6 — Cloudflare publishing
- Typed Cloudflare API client (tunnel config GET/PUT, DNS list/create/update/delete).
- Publisher: hostname validation, uniqueness, pending approval → approve → ingress + CNAME → active; unpublish; reconcile; safe error states.
- Tested against a local mock of the Cloudflare API. Live publishing blocked on real credentials (see `docs/progress.md`).

## Phase 7 — Admin dashboard generator and templates
- Admin dashboard generated from module resources (overview, list/search/filter/sort/pagination, detail, create/edit, loading/empty/error, role-aware).
- Template marketplace (search, categories, tags, preview metadata, version pinning, use-template flow).

## Phase 8 — Integration and hardening
- MCP-driven end-to-end demo (`scripts/e2e-demo.ts`, 22 checks).
- Vitest suite: unit, real-Postgres integration (ports concurrency, DB isolation, operations), MCP contract + RBAC, Cloudflare mock, generator, blueprint, AI.
- Secret redaction (logs, errors, tool responses), audit events, stale-operation recovery, preview cleanup.
- Documentation set (this folder), production compose, OpenBot MCP connection example.

## Deviations / decisions recorded
- **Generated site data layer:** `pg` + generated SQL migrations tracked in `_wf_migrations` (instead of Prisma) — deterministic, no engine binaries, smaller image. Equivalent typed migration system per PRD §2.2.
- **Generated site backend:** Fastify custom server in the same container as Next.js (single port per site) — simpler isolation/port allocation than two containers.
- **Preview asset prefix:** Next `assetPrefix` + `withBase` helper (not `basePath`) so the gateway can strip its prefix and Next still serves pages at root upstream.
- **Component count:** 31 registry components (prompt listed 29 named ones plus `StatsBand` and `CTAButton`).
