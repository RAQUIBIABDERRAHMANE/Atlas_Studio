# Cloudflare integration

WebFactory publishes websites through the **existing** Cloudflare Tunnel using the Cloudflare API — **no new tunnel is created per website**. The tunnel is expected to be **remotely managed** (configured via the Cloudflare dashboard/API), which was confirmed as the deployment mode for this project.

## Credentials (server-side only)

Set in the platform environment (`.env` on the host; never in git, never returned by API/MCP, redacted from logs):

| Variable | Meaning |
| --- | --- |
| `CLOUDFLARE_ENABLED=true` | Enables live tunnel/DNS changes. When false, routes can still be requested/approved locally but the approve step fails with a clear `CLOUDFLARE_ERROR`. |
| `CF_API_TOKEN` | Least-privilege scoped API token (see below) |
| `CF_ACCOUNT_ID` | Cloudflare account id |
| `CF_TUNNEL_ID` | Id of the existing tunnel |
| `CF_ZONE_ID` | Zone id of the domain (for DNS records) |
| `CF_BASE_DOMAINS` | Comma-separated apex domains allowed for website hostnames (e.g. `my-domain.com`). Empty = any valid subdomain. |
| `CF_REQUIRE_APPROVAL` | `true` by default — publishing needs explicit approval. |

### Least-privilege token

Create a **Custom API Token** in Cloudflare with exactly:

- **Account → Cloudflare Tunnel → Edit** (scoped to the account)
- **Zone → DNS → Edit** (scoped to the zone(s) in `CF_BASE_DOMAINS`)

No Global API Key, no account-wide admin.

## Publish workflow (approval by default)

1. **Request** — `website_publish { website_id, hostname }` (or dashboard Publish):
   - validates hostname: lower-case FQDN, must be a **subdomain** (apex not allowed), must be under `CF_BASE_DOMAINS`, unique across routes (`HOSTNAME_TAKEN`), and the deployment must be **healthy**;
   - creates a `domain_routes` row with `state = pending_approval` (no external call) and an `operations` row (`awaiting_approval`) with the route id.
2. **Approve** — `website_publish_approve { operation_id | route_id, approval_ref }` (or dashboard "Approve & publish"):
   - reads the current tunnel configuration (`GET /accounts/{account_id}/cfd_tunnel/{tunnel_id}/configurations`);
   - preserves every other hostname rule (other websites + operator rules), inserts/replaces `{ hostname, service: "http://localhost:<port>" }` before the catch-all rule, and writes it back (`PUT`);
   - upserts a **proxied CNAME** `hostname → <tunnel_id>.cfargotunnel.com` in the zone;
   - marks the route `active`, records `published_at`, `approval_ref`, `tunnel_ref`, `dns_record_id`, sets the website status to `published`.
   - On error: route → `failed` with a sanitized `last_error` (no token material); safe to retry.
3. **Status** — `website_status` returns `public_url: https://<hostname>` and the routes list; `cloudflare_routes_list` shows all routes and Cloudflare config state.
4. **Unpublish** — `website_unpublish` / dashboard: removes the hostname from tunnel ingress (again preserving other rules), deletes the DNS record, marks the route `inactive`; if no active route remains the website returns to `healthy`.
5. **Reconcile** — `cloudflare_reconcile { fix? }` compares desired (active WebFactory routes) with actual tunnel ingress. Drift is reported **only for WebFactory-managed hostnames** (active route missing or pointing at the wrong port; a route that is no longer active but still present in the tunnel). Other hostnames in the same tunnel are returned as `unmanaged` and are never modified: `fix: true` re-adds/fixes WebFactory routes, removes stale WebFactory rules, and preserves operator rules, their order, the catch-all rule and other config fields (e.g. `warp-routing`).

## Example

```
website:  restaurant (port 3001)
hostname: restaurant.example.com
tunnel:   existing tunnel id  →  ingress { hostname: restaurant.example.com, service: http://localhost:3001 }
DNS:      CNAME restaurant.example.com → <tunnel_id>.cfargotunnel.com (proxied)
```

## Error handling

| Code | When |
| --- | --- |
| `HOSTNAME_INVALID` | Not a valid FQDN / apex domain / outside `CF_BASE_DOMAINS` |
| `HOSTNAME_TAKEN` | Another non-inactive route uses the hostname |
| `CLOUDFLARE_ERROR` | Disabled or missing credentials, API failure (message sanitized, status mapped) |
| `APPROVAL_REQUIRED` | Publish requested without approval under `CF_REQUIRE_APPROVAL=true` (returned as `awaiting_approval`, not an error) |

## Testing

`packages/core/test/cloudflare-ai.test.ts` runs the real client and publisher against an in-memory fake Cloudflare API (via `fetchImpl`): tunnel config read/write preserving existing rules, CNAME create/delete, request → pending → approve → active, duplicate/invalid hostname rejection, failure → `failed` → retry, unpublish cleanup, reconcile drift/fix, and unconfigured-credentials error.

## Live status

Live publishing was **not** exercised against the real Cloudflare account in this environment: no `CF_API_TOKEN` / account / tunnel / zone credentials were available on the dev machine. Provide them on the Linux host and run `E2E_APPROVE_PUBLISH=true npm run e2e:demo` (or approve from the dashboard) to configure the route and verify `https://<hostname>/api/health`.
