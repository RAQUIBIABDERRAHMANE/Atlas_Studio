# MCP tools

The MCP server (`apps/mcp-server`) exposes 34 tools. Run `npm run mcp` (stdio) or `npm run mcp:http` (streamable HTTP on `127.0.0.1:4110/mcp`). Every tool:

- validates input with a Zod schema (advertised as JSON Schema in `tools/list`),
- authenticates the caller (API token → user → role + website memberships),
- enforces RBAC per tool/website,
- returns JSON text + `structuredContent`; errors return `isError: true` with `{ "error": { "code", "message", "details"? } }`,
- never returns secrets (tokens, DB passwords, Cloudflare credentials).

## Typical Atlas flow

```
templates_search / registry_components_list / registry_modules_list / registry_schemas_list
        │
website_create { intent, idempotency_key }                 → { website_id, blueprint_version, template_id }
        │
website_blueprint_validate { website_id }                  → { status: valid, planned: { modules, schemas, components, adminResources } }
website_blueprint_update { website_id, blueprint_patch }   → new version (never discards previous)
        │
website_generate { website_id }                            → { status: accepted, operation_id }
operation_get { operation_id }  … poll until succeeded/failed
        │
website_preview_start { website_id }                       → { operation_id } → result { url, port, revision }
website_preview_status { website_id | operation_id }
        │
website_deploy { website_id, idempotency_key }             → { operation_id } → result { deployment_id, port, local_url, health }
        │
website_publish { website_id, hostname }                   → { status: awaiting_approval, operation_id, route_id }  (default policy)
website_publish_approve { operation_id, approval_ref }     → { operation_id } → result { url }
website_status { website_id }                              → deployment, port, routes, public_url, database, preview
```

Long-running tools return immediately with `{ "status": "accepted", "operation_id", "website_id", "stage", "progress", "message" }` and run in the background; `operation_get` returns real stage events.

## Tool catalog

### Websites & blueprints
| Tool | Permission | Description |
| --- | --- | --- |
| `website_create` | `website.create` | Create website + initial validated blueprint from `intent`, `name`, `template_id`, `hostname`, or a full `blueprint`. Idempotency via `idempotency_key`. |
| `website_list` | authenticated | List websites visible to the caller (filter by `status`, `query`). |
| `website_get` | `website.view` | Website metadata, blueprint summary, lifecycle, deployment, routes, preview, DB. |
| `website_status` | `website.view` | Live runtime state incl. `port`, `local_url`, `public_url`, `routes`, `database`, `recent_operations`. |
| `website_blueprint_get` | `website.view` | Current (or `version`) blueprint + version list. |
| `website_blueprint_validate` | `website.view` | Validate stored blueprint or supplied payload; returns errors, warnings, questions, and the resolved plan. |
| `website_blueprint_update` | `website.update` | Create a new blueprint version from `blueprint_patch` or `from_template`; returns diff summary. |
| `website_admin_generate` | `website.generate` | Report admin config, or (with `modules`) update modules and regenerate. |
| `website_members_list` | `website.view` | List members and roles. |

### Registries & templates
| Tool | Description |
| --- | --- |
| `registry_components_list` | Components by `category` / `query` (name, category, variants, props, responsive, a11y). |
| `registry_modules_list` | Backend modules by `query` / `category` / `compatibility` (deps, schema packages, routes, admin resources). |
| `registry_schemas_list` | Schema packages by `query` / `module` / `entity`. |
| `templates_search` | Curated templates by `query` / `category` / `tags`. |
| `templates_list` | All templates (alias). |

### Generation, preview, deploy
| Tool | Permission | Notes |
| --- | --- | --- |
| `website_generate` | `website.generate` | Async. Generates workspace, provisions DB, applies migrations, writes admin. Result: revision, modules, schemas, components, admin resources. |
| `website_preview_start` | `website.preview` | Async. Builds with preview base path, starts on allocated port, health check, returns private gateway URL. |
| `website_preview_status` | `website.view` | By `website_id`, `preview_id` or `operation_id`. |
| `website_preview_stop` | `website.preview` | Stops and releases the preview. |
| `website_build` | `website.build` | Async. Runs the production build for a revision and records build state/logs. |
| `website_deploy` | `website.deploy` | Async. Builds image, allocates/reuses port, starts hardened container, health check. |
| `website_restart` | `website.restart` | Async. Restart container + health check. |
| `website_stop` | `website.stop` | Stop active deployment (port kept until delete). |
| `website_rollback` | `website.rollback` | Restore previous healthy deployment (or `target_revision`). |
| `website_logs` | `website.logs` | Build and/or runtime logs (sanitized). |
| `website_delete` | `website.delete` | Requires `confirmation` = website slug. Removes container, routes, ports, rows; drops DB only when `drop_database: true`. |

### Publishing
| Tool | Permission | Notes |
| --- | --- | --- |
| `website_publish` | `website.publish` | Validates hostname; creates `pending_approval` route + operation. If `approve: true` and `approval_ref` are given (or `CF_REQUIRE_APPROVAL=false`), publishes immediately. |
| `website_publish_approve` | `website.publish` | Approve by `operation_id` or `route_id` + `approval_ref`; updates tunnel ingress + DNS, marks active. |
| `website_unpublish` | `website.publish` | By `website_id`, `hostname`, or `route_id`; removes tunnel rule + DNS record. |
| `cloudflare_routes_list` | `routes.manage` | Routes + Cloudflare configuration status. |
| `cloudflare_reconcile` | `routes.manage` | Compare desired vs actual ingress; `fix: true` pushes desired state. |

### Platform operations
| Tool | Permission | Notes |
| --- | --- | --- |
| `operation_get` | `website.view` (if scoped) | Status, stage, progress, error, result, and full event list. |
| `operations_list` | authenticated | Recent operations (optional `website_id`, `status`). |
| `ports_list` | `ports.manage` | Range, utilization, reserved ports, active allocations. |
| `ports_reserved_set` | `ports.manage` | Replace the reserved-port list. |

## Example envelope

```json
{
  "status": "accepted",
  "operation_id": "op_01ma2d4jv…",
  "website_id": "web_01ma2d4jv…",
  "stage": "queued",
  "progress": 2,
  "message": "Starting",
  "links": {}
}
```

Poll with `operation_get`:

```json
{
  "status": "ok",
  "operation_id": "op_01ma2d4jv…",
  "kind": "website.deploy",
  "state": "succeeded",
  "stage": "done",
  "progress": 100,
  "result": { "deployment_id": "dep_…", "port": 3001, "status": "healthy", "health": "healthy", "local_url": "http://localhost:3001" },
  "events": [{ "stage": "building", "status": "running", "progress": 62, "message": "Building production container image …" }, "…"]
}
```

## Authentication

- **stdio:** `MCP_TOKEN` (a `wf_…` API token created in Dashboard → Users & access) or `MCP_PRINCIPAL_EMAIL` (existing user; defaults to the seeded platform owner).
- **HTTP:** `Authorization: Bearer wf_…`; missing/invalid → 401 before any tool runs.

## Idempotency

`website_create`, `website_generate`, `website_build`, `website_deploy` accept `idempotency_key`. Repeated calls with the same key return the existing operation/result instead of duplicating work. `website_publish` is naturally idempotent per `(website, hostname)`.

## Roles

`platform_owner`, `platform_admin` — all permissions. `developer` — create/generate/preview/build/deploy/stop/restart/rollback/logs, no publish/delete/users/ports. `website_owner` (membership) — full control of that website incl. publish/delete. `website_admin` — operate, no publish/delete. `viewer` — read-only. See `packages/shared/src/rbac.ts`.
