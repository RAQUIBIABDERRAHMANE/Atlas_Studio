import { z } from 'zod';
import { SLUG_RE, RESERVED_SLUGS } from './ids.js';

/**
 * Website Blueprint schema (PRD §6.2 + Feature 2 of the implementation brief).
 * A blueprint is the versioned, validated specification that the generator
 * compiles into a real full-stack application. It never contains secrets.
 */

export const BLUEPRINT_SCHEMA_VERSION = '1.0' as const;

export const WEBSITE_TYPES = [
  'restaurant',
  'saas',
  'ecommerce',
  'portfolio',
  'corporate',
  'hotel',
  'agency',
  'blog',
  'realestate',
  'other',
] as const;
export type WebsiteType = (typeof WEBSITE_TYPES)[number];

const hexColor = z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, 'Expected a hex color like #1a2b3c');
const nonEmpty = z.string().trim().min(1);
const safeKey = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*$/, 'Expected an identifier');

export const colorTokensSchema = z
  .object({
    primary: hexColor,
    primaryForeground: hexColor,
    secondary: hexColor,
    secondaryForeground: hexColor,
    accent: hexColor,
    accentForeground: hexColor,
    background: hexColor,
    foreground: hexColor,
    muted: hexColor,
    mutedForeground: hexColor,
    card: hexColor,
    cardForeground: hexColor,
    border: hexColor,
    destructive: hexColor,
    ring: hexColor,
  })
  .partial()
  .strict();
export type ColorTokens = z.infer<typeof colorTokensSchema>;

export const typographySchema = z
  .object({
    headingFont: nonEmpty.default('system-ui, -apple-system, "Segoe UI", sans-serif'),
    bodyFont: nonEmpty.default('system-ui, -apple-system, "Segoe UI", sans-serif'),
    /** Optional Google Fonts family names (loaded by the generated layout). */
    googleFonts: z.array(nonEmpty).max(4).default([]),
    baseSize: z.number().min(12).max(24).default(16),
    scale: z.number().min(1.1).max(1.5).default(1.25),
    headingWeight: z.number().int().min(300).max(900).default(700),
    letterSpacingTight: z.string().default('-0.02em'),
  })
  .strict();
export type Typography = z.infer<typeof typographySchema>;

export const layoutSchema = z
  .object({
    maxWidth: z.string().default('72rem'),
    radius: z.enum(['none', 'sm', 'md', 'lg']).default('md'),
    density: z.enum(['compact', 'comfortable', 'spacious']).default('comfortable'),
    containerPadded: z.boolean().default(true),
  })
  .strict();
export type LayoutTokens = z.infer<typeof layoutSchema>;

export const designSchema = z
  .object({
    theme: nonEmpty.default('default'),
    colorScheme: z.enum(['light', 'dark']).default('light'),
    colors: colorTokensSchema.default({}),
    typography: typographySchema.prefault({}),
    layout: layoutSchema.prefault({}),
    responsive: z.boolean().default(true),
    breakpoints: z
      .object({
        sm: z.number().int().min(320).default(640),
        md: z.number().int().min(480).default(768),
        lg: z.number().int().min(768).default(1024),
        xl: z.number().int().min(1024).default(1280),
      })
      .strict()
      .prefault({}),
    locale: z.string().default('en'),
    direction: z.enum(['ltr', 'rtl']).default('ltr'),
  })
  .strict();
export type DesignSystem = z.infer<typeof designSchema>;

/** A single rendered section on a page. `component` must exist in the component registry. */
export const sectionSchema = z
  .object({
    id: nonEmpty,
    component: nonEmpty,
    variant: nonEmpty.optional(),
    /** When set on a home-page section, a navigation link `/#<id>` labelled with this text is rendered in the navbar. */
    navLabel: nonEmpty.optional(),
    /** Values injected into the component's props; validated against the component's propsSchema at resolve time. */
    props: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();
export type SectionSpec = z.infer<typeof sectionSchema>;

export const pageSchema = z
  .object({
    path: z.string().regex(/^\/[a-z0-9\-/]*$/, 'Page path must start with / and be lower-case'),
    title: nonEmpty,
    description: z.string().default(''),
    sections: z.array(sectionSchema).default([]),
    /** Requires an authenticated session to view. */
    auth: z.enum(['public', 'authenticated', 'admin']).default('public'),
    /** Include a link to this page in the generated navigation bar. */
    showInNav: z.boolean().default(false),
  })
  .strict();
export type PageSpec = z.infer<typeof pageSchema>;

export const componentRefSchema = z
  .object({
    name: nonEmpty,
    version: z.string().default('1'),
    variant: nonEmpty.optional(),
  })
  .strict();

export const moduleRefSchema = z
  .object({
    name: nonEmpty,
    version: z.string().default('1'),
  })
  .strict();

export const databaseSchema = z
  .object({
    engine: z.literal('postgresql').default('postgresql'),
    packages: z.array(nonEmpty).default([]),
    /** Extra entities declared by the blueprint itself (beyond the schema packages). */
    entities: z
      .array(
        z
          .object({
            name: nonEmpty,
            description: z.string().default(''),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();

export const authSchema = z
  .object({
    enabled: z.boolean().default(false),
    /** Roles used inside the generated website. */
    roles: z.array(nonEmpty).default(['admin', 'editor', 'member', 'viewer']),
    selfRegistration: z.boolean().default(true),
    /** Allow first registered user to become site admin. */
    firstUserIsAdmin: z.boolean().default(true),
  })
  .strict();

export const adminResourceConfigSchema = z
  .object({
    resource: nonEmpty,
    label: nonEmpty,
    visible: z.boolean().default(true),
    listed: z.boolean().default(true),
    order: z.number().int().default(100),
    searchable: z.boolean().default(true),
    columns: z.array(nonEmpty).optional(),
    filters: z.array(nonEmpty).optional(),
  })
  .strict();

export const adminSchema = z
  .object({
    enabled: z.boolean().default(true),
    path: z.string().regex(/^\/[a-z0-9\-/]*$/).default('/admin'),
    title: z.string().default('Admin'),
    navigation: z.array(z.object({ label: nonEmpty, href: nonEmpty }).strict()).default([]),
    resources: z.array(adminResourceConfigSchema).default([]),
    widgets: z.array(nonEmpty).default([]),
  })
  .strict();
export type AdminConfig = z.infer<typeof adminSchema>;

export const integrationSchema = z
  .object({
    kind: nonEmpty,
    name: nonEmpty,
    enabled: z.boolean().default(true),
    /** Secrets are referenced by name only; values live in the environment, never in the blueprint. */
    configRefs: z.array(nonEmpty).default([]),
  })
  .strict();

export const envVarSchema = z
  .object({
    key: safeKey,
    description: z.string().default(''),
    required: z.boolean().default(false),
    secretRef: nonEmpty.optional(),
  })
  .strict();

export const deploymentSchema = z
  .object({
    preview: z.boolean().default(true),
    publish: z.boolean().default(false),
    hostname: z.string().nullable().default(null),
    port: z.number().int().min(3000).max(4000).nullable().default(null),
    resources: z
      .object({
        memoryMb: z.number().int().min(128).max(4096).default(512),
        cpus: z.number().min(0.1).max(4).default(0.5),
      })
      .strict()
      .prefault({}),
  })
  .strict();

export const domainSchema = z
  .object({
    hostname: z.string().nullable().default(null),
    baseDomain: z.string().nullable().default(null),
    /** When true, the platform must not auto-publish; a human approval is required. */
    requireApproval: z.boolean().default(true),
  })
  .strict();

export const projectSchema = z
  .object({
    name: nonEmpty.max(80),
    slug: z
      .string()
      .regex(SLUG_RE, 'Slug must be lower-case letters, digits and hyphens (3-63 chars)')
      .refine((s) => !RESERVED_SLUGS.has(s), 'Slug is reserved'),
    type: z.enum(WEBSITE_TYPES).default('other'),
    tagline: z.string().default(''),
    description: z.string().default(''),
    metadata: z.record(z.string(), z.string()).default({}),
  })
  .strict();

export const blueprintSchema = z
  .object({
    schemaVersion: z.literal(BLUEPRINT_SCHEMA_VERSION).default(BLUEPRINT_SCHEMA_VERSION),
    project: projectSchema,
    design: designSchema.prefault({}),
    pages: z.array(pageSchema).min(1, 'A blueprint needs at least one page').default([]),
    components: z.array(componentRefSchema).default([]),
    modules: z.array(moduleRefSchema).default([]),
    database: databaseSchema.prefault({}),
    auth: authSchema.prefault({}),
    admin: adminSchema.prefault({}),
    integrations: z.array(integrationSchema).default([]),
    environment: z.array(envVarSchema).default([]),
    deployment: deploymentSchema.prefault({}),
    domain: domainSchema.prefault({}),
  })
  .strict();

export type Blueprint = z.infer<typeof blueprintSchema>;
/** Raw (pre-parse) blueprint input shape accepted by creation/update APIs. */
export type BlueprintInput = z.input<typeof blueprintSchema>;

/** Resolved plan: the ordered, concrete set of packages a blueprint compiles to. */
export interface ResolvedPlan {
  blueprintSlug: string;
  websiteType: WebsiteType;
  /** Topologically-ordered backend modules (dependencies first). */
  modules: Array<{ name: string; version: string }>;
  /** Topologically-ordered database schema packages. */
  schemas: Array<{ name: string; version: string }>;
  /** Components used by pages/sections (unique, with pinned version). */
  components: Array<{ name: string; version: string; category: string }>;
  /** Admin resources derived from modules, ordered by blueprint config. */
  adminResources: Array<{
    resource: string;
    label: string;
    module: string;
    order: number;
    visible: boolean;
    listed: boolean;
  }>;
  /** Data model entities contributed by schema packages. */
  entities: Array<{ name: string; package: string; fields: string[] }>;
  /** Migration plans derived from schema packages. */
  migrations: Array<{ id: string; package: string; sql: string; destructive: boolean }>;
  warnings: BlueprintIssue[];
}

export interface BlueprintIssue {
  severity: 'error' | 'warning' | 'question';
  path: string;
  code: string;
  message: string;
  /** Suggested options for Atlas when the requirement is ambiguous. */
  options?: string[];
}
