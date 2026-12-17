# Deployment (Linux host)

Target topology (single host): platform API + dashboard + MCP HTTP + Dockerised PostgreSQL on the Linux server, with the existing remotely-managed Cloudflare Tunnel running there (or pointing at `localhost:<port>` on it). Generated websites are started by the platform as individual Docker containers on the `webfactory` network.

## 1. Prerequisites on the host

- Linux x86_64, Docker Engine ≥ 24 with the `docker` CLI usable by the platform user, Docker Compose plugin.
- Node.js ≥ 22 and npm ≥ 10 (used by the platform containers and by local builds).
- The existing Cloudflare Tunnel (`cloudflared`) running on this host (remotely managed).
- PostgreSQL is provided by compose (`postgres:16-alpine`); no host install needed.
- Ports: platform API `4100`, dashboard `4000`, MCP HTTP `4110` (bind to localhost), PostgreSQL `5432` (internal), website ports `3000–4000` (loopback only; reached by the tunnel).

## 2. Get the code and configure

```bash
sudo mkdir -p /opt/openbot-webfactory && sudo chown "$USER" /opt/openbot-webfactory
git clone <your-repo> /opt/openbot-webfactory   # or copy this directory
cd /opt/openbot-webfactory
cp .env.example .env
```

Edit `.env`:

```dotenv
POSTGRES_PASSWORD=<strong random>
SESSION_SECRET=<openssl rand -hex 32>
PLATFORM_OWNER_EMAIL=you@example.com
PLATFORM_OWNER_PASSWORD=<strong>
PLATFORM_URL=https://webfactory.example.com        # where the dashboard is served (tunnel hostname / reverse proxy)
CORS_ORIGINS=https://webfactory.example.com
PORT_RANGE_START=3000
PORT_RANGE_END=4000
PORT_RESERVED=4100,4000,4110,5432                 # platform ports that must never be allocated
DOCKER_ENABLED=true
DOCKER_NETWORK=webfactory
DOCKER_DB_HOST=postgres                           # service alias on the webfactory network
PREVIEW_MODE=docker
CLOUDFLARE_ENABLED=true
CF_API_TOKEN=<scoped token: Account→Cloudflare Tunnel:Edit, Zone→DNS:Edit>
CF_ACCOUNT_ID=...
CF_TUNNEL_ID=...
CF_ZONE_ID=...
CF_BASE_DOMAINS=example.com
CF_REQUIRE_APPROVAL=true
```

> `SITE_DB_HOST` must be reachable **from the host** by the platform when it applies migrations at generation time. With the compose file below Postgres is published only inside the compose network; either publish it on `127.0.0.1:5432` (add `ports: ["127.0.0.1:5432:5432"]` to the `postgres` service) and set `SITE_DB_HOST=127.0.0.1`, or run the API with `network_mode: host`. Containers reach it as `postgres:5432` via `DOCKER_DB_HOST`.

## 3. Start the platform (all in Docker)

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

What this brings up (image `openbot-webfactory:latest` built from `Dockerfile.platform`):

| Service | Container | Port (host) | Notes |
| --- | --- | --- | --- |
| `postgres` | `webfactory-postgres` | internal `5432` | Platform DB on the `webfactory` network (alias `postgres`) |
| `api` | `webfactory-api` | `127.0.0.1:4100` | Runs `db:migrate && db:seed && api`. Mounts `/var/run/docker.sock` (control plane only) and `./workspaces`; has the Docker CLI + buildx plugin to build/run website containers |
| `web` | `webfactory-web` | `127.0.0.1:4000` | Next.js dashboard (rewrites `/api` and `/preview` to `http://api:4100`) |
| `mcp-http` | `webfactory-mcp-http` | `127.0.0.1:4110` | Streamable-HTTP MCP (`/mcp`, `Authorization: Bearer wf_…`) |

How the containerized control plane talks to sites:

- Site containers are started on the same `webfactory` network and published on the host loopback (`127.0.0.1:<port>:3000`) for the Cloudflare Tunnel.
- `SITE_ACCESS_MODE=container` makes the API reach site containers by name (`<container>:3000`) for health checks and the preview gateway — no reliance on host loopback from inside the container.
- `SITE_DB_HOST=postgres` / `DOCKER_DB_HOST=postgres`: site databases are provisioned and migrated over the compose network.
- `PREVIEW_MODE=docker` is forced in compose (local tsx previews are for host dev only).
- `./workspaces` is bind-mounted at `/var/lib/openbot-webfactory/workspaces`; Docker build contexts are read there and uploaded to the daemon by the CLI, so it works with Docker-out-of-Docker (Docker Desktop or a Linux host).
- `PORT_RESERVED` defaults to the platform ports (`4100,4000,4110,5432`) so they are never allocated to a website.

Health check: `curl -s http://127.0.0.1:4100/api/health` → `{"status":"ok","db":true}`; open `http://localhost:4000`.

All ports bind to `127.0.0.1` by default. To open the dashboard on the LAN set `WEB_BIND=0.0.0.0` in `.env` and run `docker compose -f docker-compose.prod.yml up -d web` (same for `API_BIND`, `MCP_BIND`; consider a TLS reverse proxy).

> **Docker Desktop DNS note:** image builds inside containers (`npm install`) need Docker's embedded DNS to resolve the npm registry. If `docker run --rm alpine nslookup registry.npmjs.org` hangs on your machine, restart Docker Desktop (or fix the host DNS) before using Docker-mode previews/builds.

**Alternative (dev on the host, only Postgres in Docker):** `docker compose up -d postgres`, then `npm run api` / `npm run web` / `npm run mcp` (see README). Keep `PREVIEW_MODE=local` and `SITE_ACCESS_MODE=host` for that mode.

### Reverse proxy / tunnel for the platform itself

Expose the dashboard (and optionally the API) under a hostname, e.g. add an ingress rule to the existing tunnel for `webfactory.example.com → http://localhost:4000`, or run nginx/Caddy in front. Do **not** expose `4110` (MCP HTTP) publicly without TLS/auth — prefer stdio on the same host or an authenticated internal path.

## 4. Connect OpenBot / Atlas

- **Same host (stdio, recommended):** in OpenBot's MCP config add the `openbot-webfactory` server from `openbot-mcp.example.json` with `MCP_TOKEN` set to a `wf_…` token you create in the dashboard (Users & access → New token).
- **Remote (streamable HTTP):** `http://<host>:4110/mcp` with header `Authorization: Bearer wf_…`.

## 5. Verify

```bash
npm run e2e:demo                       # create → preview → deploy → verify → publish approval gate
E2E_APPROVE_PUBLISH=true npm run e2e:demo   # also configures tunnel + DNS and returns the public URL
```

Or use the dashboard at `http://<host>:4000` (login with the seeded owner), create a website, watch the pipeline, preview, deploy, approve publishing.

## 6. Operations

- **Logs:** `docker compose -f docker-compose.prod.yml logs -f api` (structured pino JSON; secrets redacted). Website runtime logs: dashboard → website → Logs, or `docker logs wf-site-<slug>`.
- **Backups:** `pg_dump` the platform DB and each `wf_<slug>` database; workspaces live under `WORKSPACES_DIR` (volume `webfactory_workspaces`). `docker run --rm -v webfactory_webfactory_pgdata:/data alpine tar czf - /data` for volumes.
- **Cleanup:** previews expire automatically (`PREVIEW_TTL_MINUTES`, 60 s cleanup loop); stale operations are marked failed on boot; failed deploys remove their container and release their port.
- **Tunnel mode:** this integration targets a **remotely-managed** tunnel (config via API). If your tunnel is locally managed (`~/.cloudflared/config.yml`), switch it to remotely managed in the Cloudflare dashboard or adapt `packages/core/src/cloudflare.ts` to edit the YAML + reload cloudflared.
- **Ports:** 3000–4000; edit reserved ports from the dashboard (Ports) or `ports_reserved_set`; range is `PORT_RANGE_START/END`.
- **Updating:** pull, `docker compose -f docker-compose.prod.yml up -d --build`; platform migrations run automatically; generated sites are unaffected until redeployed.

## 7. systemd alternative (without compose for api/web)

```ini
# /etc/systemd/system/openbot-webfactory-api.service
[Unit]
Description=OpenBot WebFactory API
After=network.target docker.service
Requires=docker.service

[Service]
WorkingDirectory=/opt/openbot-webfactory
EnvironmentFile=/opt/openbot-webfactory/.env
ExecStart=/usr/bin/npm run api
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

Run `postgres` from compose, then enable `openbot-webfactory-api` and a similar unit for `npm run web` / `npm run mcp:http`.

## Environment reference

See `.env.example` in the repository root for every variable with defaults and comments.
