# Architecture

## Overview

```
OpenBot / Atlas
      │  MCP (stdio or streamable HTTP, bearer token)
      ▼
apps/mcp-server ───────────────┐          apps/web (Next.js dashboard :4000)
   (34 tools, RBAC, ops)       │                 │ /api + /preview proxy
                               ▼                 ▼
                        packages/core  ◄───  apps/api (Fastify :4100)
   operations · ports · site DB · docker · cloudflare · pipeline · AI
                               │
        ┌──────────────────────┼─────────────────────────┐
        ▼                      ▼                         ▼
  Platform PostgreSQL   Docker daemon (CLI, no shell)   Cloudflare API
  (metadata)            generated site containers       (remote tunnel config + DNS)
                               │
                        per-website PostgreSQL database + role
```

- **Control plane** = `apps/api`, `apps/mcp-server`, `apps/web`, `packages/*` — trusted; talks to Docker and Cloudflare.
- **Data plane** = generated websites: each is a Next.js + Fastify image in its own hardened container on its own port and its own PostgreSQL database/role.
- The MCP server and the HTTP API are both thin adapters over the same `packages/core` services; they share the platform database and the workspace directory.

## Key packages

| Package | Responsibility |
| --- | --- |
| `shared` | Zod blueprint schema, registry manifest types, RBAC matrix, statuses, `AppError`, secret redaction, password hashing (scrypt) |
| `db` | SQL migrations (`migrations/*.sql`), pooled `pg` client, typed repositories for users/sessions/tokens/websites/blueprints/revisions/deployments/ports/routes/databases/previews/operations/audit/settings |
| `auth` | Login, sessions (HttpOnly cookie `wf_session`, sha256-hashed token), API tokens, `can(principal, permission, websiteId?)` |
| `blueprint` | `validateBlueprint` (schema, route collisions, component/module/schema existence, dependency closure, policy, ambiguity questions), `resolveBlueprint` (topological module/schema order, components, admin resources, migrations), versioning/diff, 9 templates |
| `registry-components` | 31 components: manifests (props, variants, a11y, responsive, docs, tags) + real TSX sources copied into generated sites |
| `registry-modules` | 9 backend modules: manifests (deps, schema packages, routes, admin resources, permissions) + Fastify plugin sources |
| `registry-schemas` | 8 PostgreSQL schema packages: entities, constraints, indexes, ordered SQL migrations, dependency graph |
| `generator` | Blueprint → workspace files (Next.js App Router pages, Fastify custom server, API modules, admin dashboard, SQL migrations, Dockerfile, README, manifest) |
| `core` | `operationsService` (Operation + append-only events), `portsService` (transactional allocator), `siteDbService` (per-site DB+role), `dockerManager` (execFile CLI wrapper), `cloudflareService` (remote tunnel + DNS + approval + reconcile), `pipelineService` (generate → preview → deploy → lifecycle), `ai` (provider-independent; deterministic planner + optional HTTP provider), `createPlatform` composition |

## Data model (platform DB)

`users`, `sessions`, `api_tokens`, `websites`, `website_memberships`, `blueprint_versions`, `revisions`, `deployments` (one active per website via partial unique index), `port_reservations` (PK on port), `previews`, `domain_routes` (unique hostname), `database_instances`, `operations` + `operation_events`, `template_installs`, `audit_events`, `settings`.

Migrations live in `packages/db/migrations/` and are applied by `npm run db:migrate` (advisory-locked, tracked in `schema_migrations`).

## Website lifecycle

`draft → blueprint_validated → generating → preview_building → preview_ready → deploying → healthy → published` (with `stopped`, `failed`, `deleted` side states). Every transition is driven by an `Operation` row with real stage events (`blueprint_created`, `components_resolved`, `modules_resolved`, `database_resolved`, `frontend_generated`, `backend_generated`, `migrations_generated`, `admin_generated`, `building`, `starting_preview`, `health_check`, `preview_ready`, `deploying`, `starting`, `publishing`, …).

## Generated website runtime

One container, one port (allocated 3000–4000):

- **Fastify custom server** (`server/index.ts`) handles `/api/*` (health, auth, module routes, admin CRUD) and delegates everything else to Next.js (`next({ dev: false })`).
- **Next.js 16 App Router** pages generated from blueprint sections; design tokens emitted as `--wf-*` CSS variables; registry components copied to `components/registry/`.
- **PostgreSQL** accessed with `pg` + parameterized SQL; SQL migrations in `server/migrations/*.sql` applied at startup and tracked in `_wf_migrations`. (Prisma was considered; the SQL-migration + typed repository approach was chosen for deterministic offline codegen and a smaller runtime image — see `docs/database-registry.md`.)
- **Admin dashboard** generated from module admin-resource descriptors at `/admin`: overview (real counts), list with search/filter/sort/pagination, detail, create/edit forms, loading/empty/error states, permission-aware (admin edits, editor read-only; server enforces on every endpoint).
- **Preview builds** are built with `NEXT_BASE_PATH=/preview/<previewId>/<relayToken>` (asset prefix) and `NEXT_DIST_DIR=.next-preview` so previews are served through the authenticated gateway while production builds stay at `/`.

## Preview gateway

`GET /preview/:previewId/:token/*` on the API (proxied by the dashboard): verifies an HMAC-SHA256 token (preview id + expiry, signed with `SESSION_SECRET`), checks the preview row is live and not expired, then streams the request to `127.0.0.1:<preview port>`. Bad/expired tokens → 401/404. Previews expire after `PREVIEW_TTL_MINUTES` and are torn down by a 60 s cleanup loop.

## Deployment manager

- Build: `docker build` of the workspace (multi-stage Dockerfile: `npm install` → `next build` → prune → `node:22-alpine` runner with `USER app`).
- Run flags: `--cap-drop ALL --security-opt no-new-privileges --pids-limit --memory --cpus --read-only --tmpfs /tmp … --network webfactory -p 127.0.0.1:<port>:3000` with healthcheck. No Docker socket, no host mounts, no platform secrets (only the site's own `DATABASE_URL` and a per-deployment `SESSION_SECRET`).
- Port is revalidated with a real bind probe immediately before starting the container; the old container is replaced by name only after the new one passes its health check. Rollback restarts the previous healthy container.
- State persisted in `deployments`, `port_reservations`, `revisions`, `operations`.

## Port allocator

`port_reservations` has the port as primary key; allocation runs in a transaction holding `pg_advisory_xact_lock(424242)` — it reads non-released reservations + configured reserved ports (`settings['ports.reserved']`, editable via API/MCP), picks the lowest free port in `[PORT_RANGE_START, PORT_RANGE_END]`, and inserts. Concurrency test: 20 parallel callers over 10 ports → exactly 10 unique allocations, 10 `PORT_EXHAUSTED`.

## Site database isolation

`siteDbService.ensure` creates role `wf_<slug>` (LOGIN, NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT) and database `wf_<slug>` owned by it, revokes `ALL/CONNECT/TEMPORARY` from `PUBLIC`, grants them only to the site role, and revokes `CREATE ON SCHEMA public FROM PUBLIC` server-wide. The password is random per site, stored server-side only (settings row), never returned by API/MCP. Dropping is explicit (`dropDatabase=true` on delete).

## Cloudflare publishing

Remotely-managed tunnel via Cloudflare API (`/accounts/{id}/cfd_tunnel/{tunnel_id}/configurations` + `/zones/{zone}/dns_records`). Publishing is a two-step flow by default (`CF_REQUIRE_APPROVAL=true`): `website_publish` validates hostname (FQDN, subdomain, allowed base domains, uniqueness) and creates a `pending_approval` route + operation; approval updates tunnel ingress (preserving existing rules), upserts the proxied CNAME to `<tunnelId>.cfargotunnel.com`, marks the route active. `cloudflare_reconcile` compares desired vs actual ingress and can fix drift. See `docs/cloudflare-integration.md`.

## AI abstraction

`AIProvider` interface (`interpret`, `enrich`). Default `deterministicProvider`: keyword detection for website type, modules, palette, project name and hostname, combined with the template defaults — no network, no API key. Optional `httpProvider` posts to a configurable endpoint; the generator itself never imports a vendor SDK.
