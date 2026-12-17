# OpenBot WebFactory

Self-hosted AI-powered full-stack website creation, preview, deployment and publishing platform — driven by **OpenBot / Atlas** through the **Model Context Protocol (MCP)**.

Atlas sends a natural-language request. WebFactory builds a versioned **Website Blueprint**, resolves reusable **frontend components**, **backend modules** and **PostgreSQL schema packages**, generates a real Next.js + Fastify application with an **admin dashboard**, shows a **live protected preview**, builds a hardened **Docker container** on an **auto-allocated port (3000–4000)**, and publishes it through the existing **Cloudflare Tunnel** after explicit approval.

> Status: working end-to-end on a single host. See [`docs/progress.md`](docs/progress.md) for what is implemented, what was tested, and what is blocked on external credentials (Cloudflare API token, Linux host).

## Repository layout

```
apps/
  api/            Fastify management API + authenticated preview gateway
  mcp-server/     MCP server (stdio + streamable HTTP) — 34 tools
  web/            Next.js dashboard (overview, websites, builder workspace, templates, registries, ports, routes, users, settings)
packages/
  shared/         Types, Zod blueprint schema, RBAC matrix, statuses, errors + secret redaction
  db/             Platform PostgreSQL: SQL migrations, pool, repositories
  auth/           Sessions, API tokens, permission checks
  blueprint/      Blueprint validation, dependency resolution, versioning, 9 curated templates
  registry-components/  31 React/Tailwind components (manifests + real TSX sources)
  registry-modules/     9 backend modules (manifests + Fastify plugin sources)
  registry-schemas/     8 PostgreSQL schema packages (entities + SQL migrations)
  generator/      Blueprint → runnable Next.js + Fastify workspace (pages, API, admin, migrations, Dockerfile)
  core/           Services: operations, ports allocator, site DB provisioning, Docker manager, Cloudflare publisher, pipeline, AI provider
docs/             Architecture, plan, deployment, security, MCP tools, registries, cloudflare, testing, progress
scripts/          e2e-demo.ts (MCP-driven end-to-end demonstration)
```

## Quick start — everything in Docker

```bash
cp .env.example .env          # edit SESSION_SECRET, POSTGRES_PASSWORD, PLATFORM_OWNER_PASSWORD (+ CF_* for publishing)
docker compose -f docker-compose.prod.yml up -d --build
```

Dashboard → http://localhost:4000 · API → http://localhost:4100/api/health · MCP HTTP → http://127.0.0.1:4110/mcp.
This starts PostgreSQL, the API (with Docker CLI/buildx to build and run website containers), the dashboard and the MCP HTTP server. See [docs/deployment.md](docs/deployment.md) for details.

## Quick start (dev on the host, Windows or Linux)

Prerequisites: Node.js ≥ 22, Docker (for PostgreSQL + deployments), npm.

```bash
cp .env.example .env          # edit PLATFORM_OWNER_PASSWORD, SESSION_SECRET
docker compose up -d postgres # platform PostgreSQL on :5432 (network `webfactory`)
npm install
npm run db:migrate && npm run db:seed

npm run api                   # Management API → http://localhost:4100
npm run web                   # Dashboard     → http://localhost:4000 (proxies /api and /preview)
npm run mcp                   # MCP server on stdio (for OpenBot / Atlas)
# npm run mcp:http            # optional streamable-HTTP MCP on 127.0.0.1:4110/mcp
```

Sign in at `http://localhost:4000` with the seeded platform owner (`PLATFORM_OWNER_EMAIL` / `PLATFORM_OWNER_PASSWORD`).

### End-to-end demonstration (MCP)

With the API running (or just the DB + Docker daemon), run:

```bash
npm run e2e:demo
```

This drives the MCP server with the Atlas prompt *"Create a modern restaurant website called Atlas Restaurant… Publish it at atlas-restaurant.my-domain.com"* and verifies 22 real checks: create → validate → generate → preview (gateway serves page/API, rejects forged token) → Docker deploy on an allocated port → site renders → auth register/login/session → admin menu CRUD → public menu → reservation persists (201) and validates (422) → admin lists it → admin API requires auth → isolated DB has the required tables → reservation row in the website DB → publish waits for explicit approval. Set `E2E_APPROVE_PUBLISH=true` (with Cloudflare credentials) to also configure the tunnel route + DNS.

## Configuration

All configuration is environment-based; see [`.env.example`](.env.example). Secrets are read server-side only and never returned by the API or MCP tools.

| Area | Variables |
| --- | --- |
| Platform DB | `DATABASE_URL`, `PROVISION_DATABASE_URL`, `SITE_DB_HOST`, `SITE_DB_PORT` |
| API / UI | `API_PORT` (4100), `PLATFORM_URL`, `SESSION_SECRET`, `CORS_ORIGINS` |
| Bootstrap | `PLATFORM_OWNER_EMAIL`, `PLATFORM_OWNER_PASSWORD` |
| Ports | `PORT_RANGE_START` (3000), `PORT_RANGE_END` (4000), `PORT_RESERVED` (also editable in UI / MCP `ports_reserved_set`) |
| Docker | `DOCKER_ENABLED`, `DOCKER_NETWORK` (webfactory), `DOCKER_DB_HOST` (postgres), `DOCKER_MEMORY_MB`, `DOCKER_CPUS`, `DOCKER_PIDS_LIMIT` |
| Preview | `PREVIEW_MODE` (`local` for dev, `docker` for production), `PREVIEW_TTL_MINUTES` |
| Cloudflare | `CLOUDFLARE_ENABLED`, `CF_API_TOKEN`, `CF_ACCOUNT_ID`, `CF_TUNNEL_ID`, `CF_ZONE_ID`, `CF_BASE_DOMAINS`, `CF_REQUIRE_APPROVAL` |
| AI | `AI_PROVIDER` (`none` → deterministic planner; `http` → generic endpoint), `AI_HTTP_ENDPOINT`, `AI_HTTP_API_KEY`, `AI_HTTP_MODEL` |

## Connecting OpenBot / Atlas

The MCP server is a standard MCP server. Copy [`openbot-mcp.example.json`](openbot-mcp.example.json) into OpenBot's MCP server configuration and set the paths/credentials:

- **stdio (recommended, same host):** command `npm run mcp --prefix /opt/openbot-webfactory` with `MCP_TOKEN=<wf_… API token>` (create one in Dashboard → Users & access → New token) or `MCP_PRINCIPAL_EMAIL`.
- **streamable HTTP (remote):** run `npm run mcp:http`, point Atlas at `http://<host>:4110/mcp` with `Authorization: Bearer <wf_… token>`.

Every tool authenticates the token → user → role + memberships and enforces RBAC. See [`docs/mcp-tools.md`](docs/mcp-tools.md) for all 34 tools and the typical Atlas flow.

## Documentation

- [Architecture](docs/architecture.md) — components, data model, trust boundaries
- [Implementation plan](docs/implementation-plan.md) — phases and status
- [Progress](docs/progress.md) — completed/current, tests, known issues, next actions
- [Deployment](docs/deployment.md) — Linux host setup, production compose, systemd
- [Security](docs/security.md) — isolation, secrets, RBAC, approvals
- [MCP tools](docs/mcp-tools.md) — tool catalog, envelopes, examples
- [Blueprint schema](docs/blueprint-schema.md)
- [Component registry](docs/component-registry.md) · [Backend module registry](docs/backend-module-registry.md) · [Database registry](docs/database-registry.md)
- [Cloudflare integration](docs/cloudflare-integration.md) — least-privilege token, tunnel mode, publish/reconcile
- [Testing](docs/testing.md)

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | TypeScript strict check of all platform packages and apps |
| `npm test` | Vitest suite (unit + real-Postgres integration + MCP contract) |
| `npm run db:migrate` / `db:seed` / `db:reset` | Platform schema management |
| `npm run api` / `web` / `mcp` / `mcp:http` | Run services |
| `npm run e2e:demo` | Full MCP-driven demonstration |
