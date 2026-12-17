# Database registry

Location: `packages/registry-schemas`. Eight reusable PostgreSQL schema packages. Each package declares entities (for discovery/docs), ordered SQL migrations, dependencies and compatibility.

## Packages

| Package | Deps | Tables |
| --- | --- | --- |
| `auth` | — | `site_users` (unique lower(email)), `site_sessions` (unique token_hash, FK user) |
| `cms` | `auth` | `cms_categories`, `cms_posts` (status, category FK, author FK, published_at) |
| `booking` | `auth` | `reservations` (status CHECK pending/confirmed/cancelled/completed, party_size CHECK 1–100, user FK) |
| `customers` | `auth` | `customers` (unique lower(email), user FK) |
| `products` | — | `product_categories` (unique name/slug, sort_order), `products` (price_cents ≥ 0, active, featured, category FK) |
| `orders` | `customers`, `products` | `orders` (unique order_number, status CHECK, total_cents ≥ 0, customer FK), `order_items` (order FK cascade, product FK set null, quantity > 0) |
| `notifications` | — | `notifications` (channel, recipient, subject, body, status, sent_at) |
| `files` | `auth` | `files` (filename, mime_type, size_bytes, unique storage_key, uploaded_by FK) |

## Manifest format (`SchemaManifest`)

`name`, `version`, `title`, `description`, `dependencies: [{ name, range }]`, `entities: [{ name, table, description, fields[{ name, type, nullable?, default?, unique?, primaryKey?, references?, enum? }], indexes, constraints }]`, `migrations: [{ id, description, sql, destructive }]`, `docs`, `compatibility`.

## Resolution & migration generation

- `resolveSchemaPackages(names)` returns packages in dependency-first topological order, detects cycles, checks version ranges, and reports missing packages.
- `resolveBlueprint` unions blueprint `database.packages` with modules' schema packages (+ transitive deps), dedupes migrations by id, and preserves order. `destructive: true` migrations are flagged and must be approved before applying (enforced by policy; current packages are all non-destructive).
- The generator writes `server/migrations/NNNN_<pkg>_<id>.sql` in order.
- The platform also applies the same migrations directly to the site database during generation (as the site role) and records applied ids in `database_instances`.

## Migration execution & tracking

Generated sites run `server/migrations.ts` at startup (before listening): it creates `_wf_migrations (id TEXT PRIMARY KEY, applied_at)` if absent, then applies pending files in lexical order, each inside a transaction together with its `INSERT INTO _wf_migrations`. Failures roll back that migration and stop startup. `npm run migrate` in the site runs the same code standalone. Idempotent across restarts and redeploys.

> Note: the PRD allows "Prisma or an equivalent typed migration tool". WebFactory uses SQL migrations + a typed `pg` repository layer instead of Prisma so generation is deterministic, offline and requires no query-engine binaries in the image.

## Isolation

- Platform metadata lives in the platform DB (`webfactory`).
- Every website gets its own database `wf_<slug>` and role `wf_<slug>` (created by `siteDbService.ensure` via the provisioning connection): `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`; `REVOKE ALL/CONNECT/TEMPORARY ON DATABASE ... FROM PUBLIC`; `GRANT CONNECT, TEMPORARY` only to the site role; `REVOKE CREATE ON SCHEMA public FROM PUBLIC`. The site role owns its database and nothing else.
- Password is random (36 hex chars) per website, stored server-side only, passed only to the site's container as `DATABASE_URL`, never returned by API/MCP/logs.
- Integration test proves role A can create tables in its own DB and cannot connect to DB B.
- Dropping a site database happens only when `drop_database: true` is explicitly passed to delete.

## Schema validation

- Zod validates manifests via blueprint validation (unknown package, dependency compatibility, cycles).
- `registry_schemas_list` exposes entities/fields/migrations for Atlas discovery.
- Generated SQL uses `IF NOT EXISTS` guards and explicit constraints (CHECK/UNIQUE/FK) so partial states are safe.
