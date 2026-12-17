# Security

## Trust boundaries

- **Control plane** (`apps/api`, `apps/mcp-server`, `apps/web`, `packages/*`) is trusted: it manages Docker and Cloudflare and holds platform secrets.
- **Generated website containers are untrusted.** They receive only their own `DATABASE_URL` (site role) and a per-deployment `SESSION_SECRET` — never the Docker socket, host paths, platform DB credentials, Cloudflare tokens or other sites' data.
- Public traffic reaches a website through the Cloudflare Tunnel hostname → `127.0.0.1:<port>`. Platform administration stays on the platform API/dashboard behind authentication.

## Authentication & RBAC

- Platform accounts: scrypt password hashes (`N=16384,r=8,p=1`), opaque session tokens stored as SHA-256 hashes (`sessions.token_hash`), HttpOnly SameSite=Lax cookie `wf_session` (Secure in production), 7-day expiry, revoked on logout; login timing is uniform for unknown users.
- API tokens (`wf_…`, 24 random bytes): SHA-256 stored in `api_tokens`, used by MCP (stdio `MCP_TOKEN` or HTTP `Authorization: Bearer`), revocable from the dashboard.
- Authorization is enforced **server-side** on every HTTP route (`req.requirePerm(perm, websiteId?)`) and every MCP tool (`requirePerm`), using the role matrix in `packages/shared/src/rbac.ts` plus per-website memberships. Non-platform roles can only see websites they own or are members of (others return 404).
- Roles: `platform_owner`, `platform_admin`, `developer`, `website_owner`, `website_admin`, `viewer`. Destructive/publish actions are restricted to owners/admins; the last platform owner cannot be demoted/disabled.
- Generated websites: own scrypt passwords + hashed session tokens (`site_session`), roles admin/editor/member/viewer; admin API requires a session (401) and admin role for writes (403); `users` admin resource is admin-only.

## Container isolation (FR-DP-03/04)

Every generated website container is started with:

```
--cap-drop ALL  --security-opt no-new-privileges  --pids-limit 128
--memory 512m   --cpus 0.5   --read-only
--tmpfs /tmp:rw,noexec,nosuid,size=64m
--tmpfs /app/.next/cache:rw,noexec,nosuid,size=64m
--tmpfs /app/storage:rw,noexec,nosuid,size=64m
--network webfactory   -p 127.0.0.1:<allocated>:3000
--health-cmd "wget -qO- http://127.0.0.1:3000/api/health || exit 1"
```

- Image runs as non-root `USER app` (uid 100) in `node:22-alpine`.
- No Docker socket, no host bind mounts, no privileged mode; binds only to loopback on the host.
- Verified live: `User=app`, `ReadonlyRootfs=true`, `CapDrop=[ALL]`, `Memory=512MB`, `NanoCpus=0.5`, `PidsLimit=128`, `Privileged=false`, `Mounts=0`, `touch /etc/test` → read-only filesystem, no `/var/run/docker.sock`.

## Database isolation

- Platform DB separate from every website DB.
- Per website: role `wf_<slug>` (NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOINHERIT) + database `wf_<slug>` owned by it; `REVOKE ALL/CONNECT/TEMPORARY … FROM PUBLIC`; `GRANT CONNECT, TEMPORARY` only to the site role; `REVOKE CREATE ON SCHEMA public FROM PUBLIC`.
- Random password per site kept server-side (`settings['site.db.credentials']`), never returned via API/MCP. Dropping a DB requires explicit `drop_database: true`.
- Integration test: role A creates tables in its DB and cannot connect to DB B.

## Secrets handling

- All secrets are environment variables on the host (`.env` gitignored, `.env.example` has placeholders only).
- `redact()` / `redactString()` scrub secrets from logs, operation errors and tool error messages (keys matching secret/token/password/credential/database url/session secret; `postgres://user:pass@`; `Bearer …`; `KEY=value` patterns).
- Generated source never contains platform secrets or connection strings (test asserts this).
- Cloudflare credentials are used only in `packages/core/src/cloudflare.ts`; never returned in responses; error messages are sanitized.

## Input validation & SQL safety

- All external inputs validated with Zod (API bodies, MCP tool inputs, blueprint, generated module routes). Structured 422 errors.
- Parameterized SQL everywhere. In the generated admin CRUD engine, table/column identifiers come only from static descriptors and are checked against `^[a-z_][a-z0-9_]*$`.
- Docker CLI is invoked with `execFile` argument arrays (no shell interpolation).

## Publishing approval

- `CF_REQUIRE_APPROVAL=true` by default: `website_publish` only records a pending route and an `awaiting_approval` operation; the tunnel/DNS are not touched until `website_publish_approve` / dashboard approval supplies an `approval_ref` (recorded in the route and audit log).
- Hostnames must be unique subdomains under allowed base domains.

## Preview protection

- Preview URL embeds an HMAC-SHA256 token over `previewId + expiry` signed with `SESSION_SECRET`; the gateway verifies it, checks the preview is live/unexpired, then proxies. Bad/expired → 401/404. Previews expire after `PREVIEW_TTL_MINUTES` and are auto-cleaned. Previews are labelled "Private preview · not public"; no DNS/tunnel is created for previews.

## Audit & recovery

- `audit_events` records actor, action, target, result, metadata (no secrets) for logins, user/role changes, token create/revoke, website create/update/generate/deploy/stop/delete, publish request/approve/unpublish, reconcile, port settings.
- Operations are persisted with append-only events; on boot, operations stuck in queued/running from a previous process are marked failed (`INTERRUPTED`) so Atlas can retry. Failed deploys clean up their container and release their port; the previously healthy deployment is untouched.

## Known limitations

- Preview session cookies (`site_session`) set by a previewed site are stored for the platform origin path `/` (not path-scoped to the preview). They are scoped to the preview host only when previews are served from a separate origin; on the platform origin they are benign but share the cookie jar with the platform (different name).
- The platform API and MCP HTTP transport are intended to sit behind the host reverse proxy/tunnel and bind to localhost in production compose.
