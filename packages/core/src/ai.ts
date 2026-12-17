import {
  newId,
  slugify,
  type Blueprint,
  type BlueprintInput,
  type WebsiteType,
} from '@webfactory/shared';
import { TEMPLATES, applyTemplate, createBlueprint, normalizeBlueprint, patchBlueprint, resolveBlueprint } from '@webfactory/blueprint';
import type { TemplateManifest } from '@webfactory/shared';

/**
 * Provider-independent AI abstraction (implementation brief §3 "AI Integration").
 * The generation engine never imports a specific LLM vendor. A provider translates a
 * natural-language request into a blueprint proposal; with `none` (the default) a
 * deterministic keyword/template matcher is used so the whole pipeline works offline.
 */
export interface InterpretRequest {
  intent: string;
  name?: string;
  slug?: string;
  hostname?: string | null;
  templateId?: string;
  type?: WebsiteType;
  modules?: string[];
  /** Free-form overrides applied on top of the template-derived blueprint. */
  overrides?: Partial<BlueprintInput>;
}

export interface InterpretResult {
  blueprint: BlueprintInput;
  template: TemplateManifest;
  explanation: string;
  warnings: string[];
}

export interface AIProvider {
  readonly name: string;
  /** Turn a request into a template choice + blueprint draft. */
  interpret(req: InterpretRequest): Promise<InterpretResult>;
  /** Optional enrichment of an existing blueprint (copy, section ordering). Default: identity. */
  enrich(blueprint: Blueprint, req: InterpretRequest): Promise<Blueprint>;
}

/** Keyword matchers mapping natural language to website type + template + modules. */
const TYPE_KEYWORDS: Array<{ type: WebsiteType; words: string[] }> = [
  { type: 'restaurant', words: ['restaurant', 'bistro', 'café', 'cafe', 'menu', 'dining', 'reservation', 'reservations', 'table booking', 'food'] },
  { type: 'hotel', words: ['hotel', 'boutique stay', 'guesthouse', 'rooms', 'lodging', 'hostel', 'resort'] },
  { type: 'ecommerce', words: ['shop', 'store', 'ecommerce', 'e-commerce', 'products', 'sell', 'cart', 'checkout'] },
  { type: 'saas', words: ['saas', 'software', 'platform', 'app landing', 'pricing', 'subscription', 'product launch'] },
  { type: 'portfolio', words: ['portfolio', 'personal site', 'freelancer', 'resume', 'cv', 'showcase'] },
  { type: 'agency', words: ['agency', 'studio', 'creative', 'marketing agency', 'design studio'] },
  { type: 'blog', words: ['blog', 'articles', 'magazine', 'publication', 'newsletter', 'writing'] },
  { type: 'realestate', words: ['real estate', 'realestate', 'property', 'properties', 'listings', 'homes for sale', 'realtor'] },
  { type: 'corporate', words: ['corporate', 'company', 'consulting', 'enterprise', 'business website', 'services'] },
];

const MODULE_KEYWORDS: Array<{ module: string; words: string[] }> = [
  { module: 'auth', words: ['auth', 'authentication', 'login', 'sign in', 'signin', 'account', 'accounts', 'customer login', 'users', 'register', 'signup', 'sign up'] },
  { module: 'booking', words: ['reservation', 'reservations', 'booking', 'bookings', 'book a table', 'reserve', 'appointment', 'table'] },
  { module: 'products', words: ['menu', 'products', 'catalog', 'catalogue', 'dishes', 'shop', 'store'] },
  { module: 'orders', words: ['orders', 'checkout', 'purchase'] },
  { module: 'customers', words: ['customers', 'crm', 'clients'] },
  { module: 'cms', words: ['blog', 'posts', 'articles', 'cms', 'news'] },
  { module: 'notifications', words: ['contact', 'contact form', 'messages', 'notifications', 'email'] },
];

const TEMPLATE_BY_TYPE: Record<string, string> = {
  restaurant: 'restaurant-premium', saas: 'saas-starter', ecommerce: 'ecommerce-modern', portfolio: 'portfolio-minimal',
  corporate: 'corporate-professional', hotel: 'hotel-boutique', agency: 'agency-creative', blog: 'blog-editorial', realestate: 'realestate-listings',
};

function detectType(text: string, explicit?: WebsiteType): WebsiteType {
  if (explicit) return explicit;
  const t = text.toLowerCase();
  let best: { type: WebsiteType; score: number } | null = null;
  for (const row of TYPE_KEYWORDS) {
    let score = 0;
    for (const w of row.words) if (t.includes(w)) score += 1;
    if (score > 0 && (!best || score > best.score)) best = { type: row.type, score };
  }
  return best?.type ?? 'corporate';
}

function detectModules(text: string): string[] {
  const t = text.toLowerCase();
  const out = new Set<string>();
  for (const row of MODULE_KEYWORDS) {
    for (const w of row.words) {
      if (t.includes(w)) { out.add(row.module); break; }
    }
  }
  return [...out];
}

/** Extract a quoted or "called X" / "named X" project name from the request. */
export function extractName(intent: string, fallback: string): string {
  // Words starting with a capital letter, stopping before sentence punctuation (`. ` followed by a new word is not part of a name).
  const word = "[A-Z][A-Za-z0-9'’&-]*";
  const re = new RegExp(`\\b(?:called|named)\\s+["“']?(${word}(?:\\s+${word}){0,4})["”']?`);
  const named = re.exec(intent);
  if (named?.[1]) return named[1].trim();
  const quoted = /["“']([^"”']{2,60})["”']/.exec(intent);
  if (quoted?.[1]) return quoted[1].trim();
  return fallback;
}

export function extractHostname(intent: string): string | null {
  const m = /\b(?:at|on|hosted at|domain)\s+([a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)+)\b/i.exec(intent);
  if (m?.[1] && m[1].includes('.') && !m[1].endsWith('.html')) return m[1].toLowerCase().replace(/\.$/, '');
  return null;
}

function paletteFromText(text: string): Partial<Record<string, string>> {
  const t = text.toLowerCase();
  const out: Record<string, string> = {};
  const map: Array<[string, string, string]> = [
    ['premium', '#8b3a1f', '#faf7f2'], ['luxury', '#1c1917', '#faf7f2'], ['dark', '#111827', '#f9fafb'],
    ['minimal', '#111111', '#ffffff'], ['modern', '#2563eb', '#ffffff'], ['green', '#14532d', '#ffffff'],
    ['blue', '#1d4ed8', '#ffffff'], ['purple', '#7c3aed', '#ffffff'], ['warm', '#b45309', '#fffbf5'],
    ['red', '#b91c1c', '#ffffff'], ['elegant', '#6d4c41', '#fdfaf6'], ['ocean', '#0f766e', '#ffffff'],
  ];
  for (const [word, primary, bg] of map) {
    if (t.includes(word)) { out.primary = primary; out.background = bg; break; }
  }
  return out;
}

/**
 * Deterministic provider — no network, no API key. Combines template defaults with
 * keyword detection from the natural-language intent.
 */
export function deterministicProvider(): AIProvider {
  return {
    name: 'deterministic',
    async interpret(req: InterpretRequest): Promise<InterpretResult> {
      const intent = req.intent.trim();
      const warnings: string[] = [];
      const type = detectType(intent, req.type);
      const templateId = req.templateId ?? TEMPLATE_BY_TYPE[type] ?? 'corporate-professional';
      const template = TEMPLATES.find((t) => t.id === templateId) ?? TEMPLATES[0]!;
      if (!TEMPLATES.some((t) => t.id === templateId)) warnings.push(`Template '${templateId}' was not found; using ${template.id}`);

      const name = req.name ?? extractName(intent, template.title);
      const slug = req.slug ?? slugify(name);
      const hostname = req.hostname ?? extractHostname(intent);

      // Keyword-detected modules are added on top of the template's modules (dependency closure happens in normalize).
      const templateModuleNames = ((template.blueprint as { modules?: Array<{ name: string }> }).modules ?? []).map((m) => m.name);
      const extraModules = [...new Set([...(req.modules ?? []), ...detectModules(intent)])].filter((m) => !templateModuleNames.includes(m));
      const allModules = [
        ...templateModuleNames.map((n) => ({ name: n, version: '1' })),
        ...extraModules.map((n) => ({ name: n, version: '1' })),
      ];

      const palette = paletteFromText(intent);
      let draft = applyTemplate(template, { name, slug, modules: allModules } as Partial<BlueprintInput> & { name: string; slug: string });
      // Apply palette + hostname overrides
      const designOverrides: Partial<BlueprintInput['design']> = {};
      if (Object.keys(palette).length) {
        designOverrides.colors = { ...(draft.design?.colors ?? {}), ...palette };
      }
      draft = {
        ...draft,
        design: { ...(draft.design ?? {}), ...designOverrides } as BlueprintInput['design'],
        domain: { ...(draft.domain ?? {}), hostname: hostname ?? (draft.domain as { hostname?: string | null } | undefined)?.hostname ?? null },
        deployment: { ...(draft.deployment ?? {}), hostname: hostname ?? (draft.deployment as { hostname?: string | null } | undefined)?.hostname ?? null },
      };
      if (req.overrides) {
        draft = { ...draft, ...req.overrides, project: { ...draft.project!, ...(req.overrides.project ?? {}), name, slug } } as BlueprintInput;
      }
      // Ensure auth module when intent mentions authentication or accounts
      const normalized = normalizeBlueprint(draft);
      // Run validation to surface warnings/questions (non-fatal here)
      const check = createBlueprint(normalized);
      for (const issue of check.issues) {
        if (issue.severity === 'warning' || issue.severity === 'question') warnings.push(`${issue.code}: ${issue.message}`);
      }
      const explanation = `Selected template ${template.id} — '${template.title}' (${template.category}) — for a ${type} website named "${name}". Modules: ${(normalized.modules ?? []).map((m) => m.name).join(', ')}.${hostname ? ` Target hostname: ${hostname}.` : ''}`;
      return { blueprint: check.blueprint, template, explanation, warnings };
    },
    async enrich(blueprint: Blueprint): Promise<Blueprint> {
      return blueprint;
    },
  };
}

/**
 * Optional generic HTTP provider. The endpoint receives `{ task, request, templates }` and must
 * return `{ templateId?, name?, slug?, modules?, palette?, overrides? }`. No vendor-specific
 * request format is hardcoded — operators adapt `AI_HTTP_ENDPOINT` with a thin proxy if needed.
 */
export function httpProvider(opts: { endpoint: string; apiKey?: string; model?: string }): AIProvider {
  const base = deterministicProvider();
  return {
    name: 'http',
    async interpret(req: InterpretRequest): Promise<InterpretResult> {
      const fallback = await base.interpret(req);
      if (!opts.endpoint) return fallback;
      try {
        const res = await fetch(opts.endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(opts.apiKey ? { Authorization: `Bearer ${opts.apiKey}` } : {}) },
          body: JSON.stringify({
            task: 'interpret_website_request',
            model: opts.model || undefined,
            request: req,
            templates: TEMPLATES.map((t) => ({ id: t.id, title: t.title, category: t.category, description: t.description, tags: t.tags })),
            instructions: 'Return JSON {templateId?, name?, slug?, type?, modules?, palette?: {primary?, background?, accent?}, overrides?}.',
          }),
          signal: AbortSignal.timeout(20_000),
        });
        if (!res.ok) return { ...fallback, warnings: [...fallback.warnings, `AI endpoint returned ${res.status}; used deterministic interpretation`] };
        const data = (await res.json()) as Partial<InterpretRequest> & { palette?: Record<string, string> };
        const merged: InterpretRequest = { ...req, ...data, intent: req.intent };
        const result = await base.interpret(merged);
        if (data.palette && Object.keys(data.palette).length) {
          result.blueprint = { ...result.blueprint, design: { ...(result.blueprint.design ?? {}), colors: { ...((result.blueprint.design as { colors?: Record<string, string> } | undefined)?.colors ?? {}), ...data.palette } } } as BlueprintInput;
        }
        return result;
      } catch (e) {
        return { ...fallback, warnings: [...fallback.warnings, `AI endpoint unavailable (${(e as Error).message}); used deterministic interpretation`] };
      }
    },
    enrich: base.enrich,
  };
}

export function createAIProvider(config: { provider: 'none' | 'http'; httpEndpoint: string; httpApiKey: string; httpModel: string }): AIProvider {
  if (config.provider === 'http' && config.httpEndpoint) return httpProvider({ endpoint: config.httpEndpoint, apiKey: config.httpApiKey, model: config.httpModel });
  return deterministicProvider();
}

export { TEMPLATES, applyTemplate, patchBlueprint, resolveBlueprint, newId };
