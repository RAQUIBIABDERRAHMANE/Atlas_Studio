# Blueprint schema

A blueprint is the versioned, validated specification that the generator compiles into a website. Schema: `packages/shared/src/blueprint.ts` (Zod). Secrets are never stored in a blueprint — only references (`environment[].secretRef`, `integrations[].configRefs`).

```jsonc
{
  "schemaVersion": "1.0",
  "project": {
    "name": "Atlas Restaurant",            // required, ≤80
    "slug": "atlas-restaurant",            // lower-case a-z0-9- (3–63), reserved slugs rejected
    "type": "restaurant",                  // restaurant | saas | ecommerce | portfolio | corporate | hotel | agency | blog | realestate | other
    "tagline": "Seasonal plates, warm hospitality.",
    "description": "…",
    "metadata": {}
  },
  "design": {
    "theme": "default",
    "colorScheme": "light",                // light | dark
    "colors": {                            // hex tokens → CSS vars --wf-*
      "primary": "#8b3a1f", "primaryForeground": "#faf7f2", "secondary": "#e8dccb", "secondaryForeground": "#1d1a16",
      "accent": "#c9a227", "accentForeground": "#1d1a16", "background": "#faf7f2", "foreground": "#1d1a16",
      "muted": "#f1ebe1", "mutedForeground": "#6b6257", "card": "#ffffff", "cardForeground": "#1d1a16",
      "border": "#e2d9cb", "destructive": "#b91c1c", "ring": "#8b3a1f"
    },
    "typography": { "headingFont": "Playfair Display, Georgia, serif", "bodyFont": "Inter, system-ui, sans-serif",
                    "googleFonts": ["Playfair Display", "Inter"], "baseSize": 16, "scale": 1.25, "headingWeight": 700, "letterSpacingTight": "-0.02em" },
    "layout": { "maxWidth": "72rem", "radius": "md", "density": "comfortable", "containerPadded": true },
    "responsive": true,
    "breakpoints": { "sm": 640, "md": 768, "lg": 1024, "xl": 1280 },
    "locale": "en", "direction": "ltr"     // direction: ltr | rtl
  },
  "pages": [
    {
      "path": "/",                         // must start with /, lower-case; '/admin', '/login', '/api' reserved
      "title": "Home",
      "description": "",
      "auth": "public",                    // public | authenticated | admin
      "showInNav": false,
      "sections": [
        { "id": "hero", "component": "Hero", "variant": "center", "navLabel": null,
          "props": { "eyebrow": "Modern seasonal dining", "title": "A table waiting for you", "primaryCtaLabel": "Reserve a table", "primaryCtaHref": "/#reservations" } },
        { "id": "menu", "component": "MenuSection", "navLabel": "Menu", "props": { "title": "The menu", "columns": "2" } },
        { "id": "reservations", "component": "BookingForm", "navLabel": "Reservations", "props": { "title": "Reserve a table", "maxPartySize": 12 } }
      ]
    }
  ],
  "components": [{ "name": "Hero", "version": "1" }],       // optional explicit pins (sections' components are auto-collected)
  "modules": [{ "name": "auth", "version": "1" }, { "name": "booking", "version": "1" }, { "name": "products", "version": "1" },
              { "name": "notifications", "version": "1" }, { "name": "crud", "version": "1" }],
  "database": { "engine": "postgresql", "packages": ["auth", "booking", "products", "notifications"], "entities": [] },
  "auth": { "enabled": true, "roles": ["admin", "editor", "member", "viewer"], "selfRegistration": true, "firstUserIsAdmin": true },
  "admin": { "enabled": true, "path": "/admin", "title": "Restaurant Admin", "navigation": [], "resources": [], "widgets": [] },
  "integrations": [{ "kind": "email", "name": "smtp", "enabled": false, "configRefs": ["SMTP_URL"] }],
  "environment": [{ "key": "CONTACT_EMAIL", "description": "Where contact messages go", "required": false, "secretRef": null }],
  "deployment": { "preview": true, "publish": true, "hostname": "atlas-restaurant.my-domain.com", "port": null,
                  "resources": { "memoryMb": 512, "cpus": 0.5 } },
  "domain": { "hostname": "atlas-restaurant.my-domain.com", "baseDomain": null, "requireApproval": true }
}
```

## Validation rules (`validateBlueprint`)

- **Schema:** Zod, strict objects (unknown keys rejected), enums for types/roles/auth modes.
- **Routes:** duplicate path → `ROUTE_COLLISION`; `/admin*`, `/login`, `/api` → `RESERVED_ROUTE`; auth-gated page while auth disabled → `AUTH_REQUIRED`.
- **Components:** unknown name → `UNKNOWN_COMPONENT`; unknown variant → warning; missing required prop → `MISSING_PROP`; unknown prop → warning; invalid enum value → warning.
- **Component requirements:** `MenuSection`, `ProductGrid` → `products` module; `BookingForm` → `booking`; `ContactSection` → `notifications` (`MISSING_MODULE_FOR_COMPONENT`).
- **Modules:** unknown → `UNKNOWN_MODULE` (with options); missing dependency → `MISSING_MODULE_DEPENDENCY`; cycles → `MODULE_CYCLE`; schema packages auto-added → warning.
- **Database:** unknown package → `UNKNOWN_SCHEMA`; incompatible/cyclic deps → `SCHEMA_RESOLUTION`.
- **Auth/admin:** admin enabled without auth → warning; auth enabled without `auth` module → `AUTH_MODULE_MISSING`; `admin` role required in `auth.roles`.
- **Domain/env:** invalid hostname → `HOSTNAME_INVALID`; duplicate env key → `ENV_DUPLICATE`; hostname mismatch → warning.
- **Questions (FR-BP-06):** e.g. `RESTAURANT_EXPECTATION` for restaurant sites (confirm menu/reservations modules).

`normalizeBlueprint` fills defaults, slug, module dependency closure (e.g. `orders` → `customers` → `products`, `auth`), schema closure, and the implicit `crud` module when admin is enabled.

## Resolution (`resolveBlueprint`)

Produces `ResolvedPlan`:
- `modules` — dependency-first order (includes `crud` when admin enabled).
- `schemas` — blueprint packages ∪ modules' schema packages, dependency-first; `migrations` deduped in order with `destructive` flags.
- `components` — every section component + transitive primitives + `Navbar`/`Footer` chrome when pages have sections.
- `adminResources` — module admin descriptors ordered by blueprint `admin.resources` overrides (empty when admin disabled).
- `entities` — contributed model entities.

## Versioning

`blueprint_versions(website_id, version)` — every update (`website_blueprint_update`, API `POST /api/websites/:id/blueprint`) creates a new version; `patchBlueprint` merges top-level objects and replaces arrays; `diffBlueprints` summarizes changes. Each `revision` records the blueprint version it was generated from. Invalid updates are rejected with structured issues and never persisted.

## Templates

`templates_search` returns curated templates (`packages/blueprint/src/templates.ts`): `restaurant-premium`, `saas-starter`, `ecommerce-modern`, `portfolio-minimal`, `corporate-professional`, `hotel-boutique`, `agency-creative`, `blog-editorial`, `realestate-listings`. `applyTemplate` overlays template defaults with the website's name/slug/overrides; the template id+version is recorded in `template_installs` and `websites.template_id/template_version` (pinned per website).
