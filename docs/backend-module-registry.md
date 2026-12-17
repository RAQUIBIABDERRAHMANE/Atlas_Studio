# Backend module registry

Location: `packages/registry-modules`. Nine versioned modules, each with a manifest and a real Fastify plugin source that the generator copies into the site's `server/modules/<name>.ts`. Additional modules can be added by adding a manifest + source — no core changes required.

## Manifest format (`ModuleManifest`)

`name`, `version`, `title`, `category`, `description`, `dependencies: [{ name, range }]`, `schemaPackages: [{ name, range }]`, `permissions`, `routes: [{ method, path, description, auth, permission? }]`, `adminResources: AdminResourceDescriptor[]`, `files`, `docs`, `tags`, `compatibility`.

`AdminResourceDescriptor` drives the generated admin dashboard and CRUD API: `resource`, `alias?`, `label`, `labelSingular`, `table`, `columns[]`, `fields[]` (text/textarea/number/boolean/select/date/datetime/reference), `searchFields`, `filterFields`, `defaultSort`, `readPermission`, `writePermission`, `stats[]`.

## Modules

| Module | Deps | Schema packages | Public API | Admin resources |
| --- | --- | --- | --- | --- |
| `auth` | — | `auth` | `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `POST /api/auth/change-password` | `users` |
| `booking` | `auth` | `booking` | `POST /api/reservations`, `GET /api/reservations/mine` | `reservations` |
| `products` | — | `products` | `GET /api/products`, `GET /api/products/:id`, `GET /api/menu` | `products`, `product-categories` |
| `customers` | `auth` | `customers` | (admin CRUD) | `customers` |
| `orders` | `auth`, `customers`, `products` | `orders` | (admin CRUD) | `orders` |
| `cms` | `auth` | `cms` | `GET /api/posts`, `GET /api/posts/:slug` | `posts`, `cms-categories` |
| `notifications` | — | `notifications` | `POST /api/contact` | `notifications` |
| `files` | `auth` | `files` | (admin CRUD) | `files` |
| `crud` | — | — | generic admin engine (below) | — |

## Resolution

`resolveModules(names)` — topological, dependency-first, cycle detection, version range check (`versionSatisfies`), reports missing/incompatible dependencies, unions schema packages and admin resources. `normalizeBlueprint` auto-adds missing dependency modules and `crud` when admin is enabled; `validateBlueprint` reports missing dependencies as errors.

## Auth module details

- Passwords: scrypt (N=16384, r=8, p=1, 64-byte key) with per-password salt; constant-time verify.
- Sessions: opaque random token, sha256-hashed in `site_sessions`, HttpOnly SameSite=Lax cookie `site_session`, 7-day expiry, revocable on logout.
- Roles: `admin`, `editor`, `member`, `viewer`; first registered user becomes `admin` when `firstUserIsAdmin` is true; `selfRegistration` controls open registration.
- Admin access: `admin` and `editor` can open `/admin`; only `admin` can write (server enforces on every admin endpoint).

## Generated admin CRUD engine (`server/resources.ts`)

Registered from static descriptors (table/column names validated against an identifier regex — never from user input), all values parameterized:

- `GET /api/admin/:resource` — `page`, `pageSize`, `q` (ILIKE over `searchFields`), filters `f_<field>`, `sort`, `order` → `{ items, total, page, pageSize }`
- `GET /api/admin/:resource/:id`, `POST /api/admin/:resource`, `PATCH /api/admin/:resource/:id`, `DELETE /api/admin/:resource/:id`
- `GET /api/admin/stats` — real counts/sums for overview widgets
- Validation: required fields, type coercion (number/boolean/date/datetime), 422 with `details.fields`, 409 on unique violations, 404 on missing rows.
- Every endpoint calls `requireAdmin(req, reply, write?)` → 401/403.

## Validation & safety in generated modules

- Zod schemas on public inputs (reservations, register, login, contact); structured 422 with field errors.
- Reservation rules: future date, `HH:MM` time, party size 1–100, email format; linked to the signed-in user when present.
- Orders: totals computed/stored as non-negative integers (never trusted from a client).
- SQL: parameterized queries only; dynamic identifiers come from static descriptors and are validated.

## Tests

`validateModuleRegistry()` (in the vitest suite) checks dependencies exist and every declared file has a source. Generated modules are exercised end-to-end by `scripts/e2e-demo.ts` (auth register/login/session, admin menu CRUD, public menu, reservation 201/422, admin listing 401).
