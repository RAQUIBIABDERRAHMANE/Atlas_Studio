# Testing

## Running

```bash
docker compose up -d postgres     # integration tests use the real platform Postgres
npm run db:migrate
npm test                          # vitest run (unit + integration + MCP contract)
npm run typecheck                 # strict tsc over all platform packages + apps
npm run e2e:demo                  # full MCP-driven end-to-end demonstration (needs Docker daemon)
```

`vitest.config.ts` includes `packages/**/test/**/*.test.ts`, `apps/**/test/**/*.test.ts`, `tests/**/*.test.ts`; excludes `workspaces/**` and `node_modules`.

## Suite map (81 tests, all passing at last run)

| File | Type | Covers |
| --- | --- | --- |
| `packages/shared/test/shared.test.ts` | unit | RBAC matrix (each role's permissions, implicit vs site roles), secret redaction (keys + free text), slug/ID helpers, semver-lite ranges, error normalization |
| `packages/blueprint/test/blueprint.test.ts` | unit | All 9 templates validate + resolve; template search; restaurant resolves auth/booking/products/notifications/crud + schemas + admin resources + dependency order; route collision, reserved route, unknown component/module, missing required prop, missing module dependency, auth-gated page without auth, hostname/slug validation, ambiguity questions, module/schema closure ordering, patch/diff, package lock |
| `packages/generator/test/generate.test.ts` | unit | Restaurant workspace scaffold, Dockerfile non-root/healthcheck, module files + route code, migration order/tracking, component copies + page rendering + navbar/footer, CSS tokens + Google fonts, nav links, admin routes for 5 resources + role-aware UI markers, validation/query code, auth provider/login, **no secrets in generated source**, deterministic output; all other templates generate cleanly (portfolio has no admin) |
| `packages/core/test/cloudflare-ai.test.ts` | unit | Hostname normalization/validation/base domains; Cloudflare client against an in-memory API (config read/write preserving rules, CNAME create/delete, error sanitization, no token leakage); publisher state machine (request→pending with zero external calls, approve→ingress+DNS→active, idempotent approve, duplicate hostname 409, base-domain rejection, failure→failed→retry, unpublish cleanup, reconcile drift/fix, unconfigured credentials error); deterministic AI provider (Atlas prompt → restaurant-premium, name/slug/hostname/modules/palette; other industries; overrides; extraction edge cases) |
| `packages/core/test/core.integration.test.ts` | integration (real Postgres) | Port allocator: 20 parallel callers over 10 ports → exactly 10 unique, 10 `PORT_EXHAUSTED`; exhaustion error message; reserved ports skipped + persisted; release/reuse; active/releasing states; utilization counts. Site DB isolation: role A creates tables in own DB, cannot connect to DB B. Operations: stages/events, failure payload, idempotency key |
| `packages/core/test/mcp.test.ts` | integration (real Postgres + in-memory MCP transport) | Tool catalog (34 tools, object input schemas); registry tools; unauthenticated → UNAUTHORIZED; viewer → FORBIDDEN; website_create → blueprint_get → validate → update (new version, diff) → status → delete; invalid input handling; operation_get NOT_FOUND; ports RBAC; idempotent website_create |

## End-to-end (manual / CI with Docker)

`scripts/e2e-demo.ts` drives the MCP server with the Atlas Restaurant prompt and checks 22 things end to end (see `docs/progress.md` for the latest run). Requirements: platform Postgres running and seeded, Docker daemon available, `PREVIEW_MODE=local` (dev) or `docker`, network `webfactory` with `postgres` alias. It creates `atlas-restaurant` — run against a clean database or delete the website afterwards.

Generated-site verification performed manually during development: `tsc --noEmit` in the generated workspace, `next build` (route list), running the site against a real DB (register → admin, login, session, admin CRUD, reservation POST/422, contact, tables), preview gateway (page/assets/API via token, forged token 401), Docker deploy (health, hardening flags via `docker inspect`), delete lifecycle (container/ports/routes/DB removed).

## Concurrency, recovery, security checks

- **Concurrency:** port allocator parallel test; DB advisory lock in migrations; allocation uses `pg_advisory_xact_lock`.
- **Recovery:** `operations.recoverStale()` marks interrupted operations failed on API boot; failed deploy removes container and releases port; preview cleanup loop removes expired previews and stray preview containers.
- **Security:** RBAC unit + MCP tests; generated-source secret scan; redaction tests; container hardening verified with `docker inspect`; preview token forgery test; site DB isolation test.

## Not covered automatically here

- Real Cloudflare API calls (needs credentials) — covered by the mock; run `E2E_APPROVE_PUBLISH=true npm run e2e:demo` on the host.
- Playwright browser tests (not added; dashboard pages and preview were verified over HTTP and the builder via API/gateway checks).
- Docker deployment test in CI (requires a Docker daemon; verified manually here).
