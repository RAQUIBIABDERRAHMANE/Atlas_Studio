# Component registry

Location: `packages/registry-components`. 31 reusable React + Tailwind CSS components with **real TSX sources** that the generator copies into each website's `components/registry/`. The generator only copies what a blueprint uses (including transitive primitives), so generated sites never depend on the registry package at runtime.

## Manifest format (`ComponentManifest`)

| Field | Meaning |
| --- | --- |
| `name`, `version`, `title`, `category` | Identity; categories: `layout`, `navigation`, `actions`, `content`, `forms`, `marketing`, `business` |
| `description` | What it renders |
| `sourcePath` | File in `src/sources*.ts` copied to `components/registry/<sourcePath>` |
| `props[]` | `{ name, type (string/number/boolean/array/object/enum/node), required?, default?, description, options? }` — mirrors the TypeScript interface in the source |
| `variants[]` | Named variants with description |
| `primitives[]` | Other registry components it depends on (auto-copied) |
| `responsive` | Breakpoint behaviour |
| `accessibility[]` | A11y requirements the implementation satisfies |
| `docs`, `example`, `tags`, `compatibility` | Usage docs and metadata surfaced by `registry_components_list` and the dashboard |

## Components

**Layout:** `Container`, `Section`, `Grid`, `Stack`, `Flex`
**Navigation:** `Navbar`, `Footer`, `Breadcrumbs`, `Sidebar`
**Actions:** `Button`, `CTAButton`
**Content:** `Badge`, `Card`, `Avatar`, `Typography`, `StatsBand`
**Forms:** `Input`, `Textarea`, `Select`, `Checkbox`, `FormLayout`
**Marketing:** `Hero`, `Features`, `Testimonials`, `FAQ`, `Pricing`
**Business:** `ProductCard`, `ProductGrid`, `MenuSection`, `BookingForm`, `ContactSection`

## Design & theming

- All styling uses Tailwind utilities with `var(--wf-*)` tokens emitted from the blueprint's design system (`app/globals.css`): `--wf-primary`, `--wf-background`, `--wf-foreground`, `--wf-muted`, `--wf-border`, `--wf-ring`, `--wf-card`, `--wf-max-width`, `--wf-heading-font`, `--wf-body-font`. Customisation happens via tokens/props — never by editing the registry package.
- `NEXT_PUBLIC_BASE_PATH` + `withBase()` (`lib/base.ts`) prefix internal links and API fetches so the same components work in production (`/`) and inside previews (`/preview/<id>/<token>`).

## Data-driven components

- `MenuSection` → `GET /api/menu` (products module): categories with active products, loading/empty/error states.
- `ProductGrid` → `GET /api/products?limit=12`.
- `BookingForm` → `POST /api/reservations` (booking module): client validation + server 422 field errors, success state, `aria-live` status.
- `ContactSection` → `POST /api/contact` (notifications module).
- `Navbar` reads `AuthProvider` (`/api/auth/me`) to show Sign in / account / admin links and has an accessible mobile menu (Escape closes, focus returns).

## Accessibility & responsiveness

Semantic landmarks (`header/nav/main/footer/figure/blockquote/dl`), labelled form fields with `aria-invalid`/`aria-describedby`, `aria-current`, `aria-expanded`, `aria-live` status regions, visible focus rings, ≥44px touch targets on primary actions, fluid type with `clamp`, mobile-first grids. `prefers-reduced-motion` disables transitions.

## Usage from MCP

`registry_components_list { category?, query? }` returns name, category, variants, props, responsive, accessibility. Validation rejects unknown components and missing required props; components requiring a backend module (`MenuSection`→`products`, `BookingForm`→`booking`, `ContactSection`→`notifications`, `ProductGrid`→`products`) fail validation if the module is absent.

## Adding a component

1. Add a manifest entry in `src/manifests.ts`.
2. Add its TSX source in `src/sources.ts` / `sources2.ts` / `sources2b.ts` (client components start with `'use client'`).
3. `validateComponentRegistry()` (run in tests) checks manifest ↔ source parity, props, docs, accessibility notes.
