import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PlatformConfig } from './types.js';

function parseEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(path)) return out;
  const text = readFileSync(path, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

let cached: Record<string, string> | null = null;
function fileEnv(): Record<string, string> {
  if (cached) return cached;
  const root = process.env.WF_ROOT ?? process.cwd();
  cached = { ...parseEnvFile(resolve(root, '.env')), ...parseEnvFile(resolve(root, '.env.local')) };
  return cached;
}

export function env(name: string, fallback?: string): string | undefined {
  const v = process.env[name];
  if (v !== undefined && v !== '') return v;
  const f = fileEnv()[name];
  if (f !== undefined && f !== '') return f;
  return fallback;
}

function envInt(name: string, fallback: number): number {
  const raw = env(name);
  if (raw === undefined) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

function envBool(name: string, fallback: boolean): boolean {
  const raw = env(name);
  if (raw === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
}

function envList(name: string, fallback: string[] = []): string[] {
  const raw = env(name);
  if (raw === undefined) return fallback;
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function loadConfig(overrides: Partial<PlatformConfig> = {}): PlatformConfig {
  const portRangeStart = envInt('PORT_RANGE_START', 3000);
  const portRangeEnd = envInt('PORT_RANGE_END', 4000);
  const databaseUrl = env('DATABASE_URL', 'postgres://webfactory:webfactory@localhost:5432/webfactory')!;
  const platformUrl = env('PLATFORM_URL', 'http://localhost:4100')!;
  const cookieSecureRaw = env('COOKIE_SECURE');
  const cookieSecure = cookieSecureRaw !== undefined ? ['1', 'true', 'yes', 'on'].includes(cookieSecureRaw.toLowerCase()) : platformUrl.startsWith('https://');
  const cfg: PlatformConfig = {
    nodeEnv: env('NODE_ENV', 'development')!,
    apiHost: env('API_HOST', '0.0.0.0')!,
    apiPort: envInt('API_PORT', 4100),
    platformUrl,
    cookieSecure,
    sessionSecret: env('SESSION_SECRET', 'dev-only-session-secret-change-me-please-32')!,
    databaseUrl,
    provisionDatabaseUrl: env('PROVISION_DATABASE_URL', databaseUrl)!,
    siteDbHost: env('SITE_DB_HOST', 'localhost')!,
    siteDbPort: envInt('SITE_DB_PORT', 5432),
    siteAccessHost: env('SITE_ACCESS_HOST', '127.0.0.1')!,
    siteAccessMode: (env('SITE_ACCESS_MODE', 'host') === 'container' ? 'container' : 'host'),
    siteBindAddress: env('SITE_BIND_ADDRESS', '127.0.0.1')!,
    publicServiceHost: env('PUBLIC_SERVICE_HOST', 'localhost')!,
    siteDbAdminUrl: env('SITE_DB_ADMIN_URL') ?? null,
    platformOwnerEmail: env('PLATFORM_OWNER_EMAIL', 'owner@webfactory.local')!,
    platformOwnerPassword: env('PLATFORM_OWNER_PASSWORD', 'change-me-now')!,
    workspacesDir: resolve(env('WORKSPACES_DIR', './workspaces')!),
    portRangeStart,
    portRangeEnd,
    portReserved: envList('PORT_RESERVED', []).map((s) => Number.parseInt(s, 10)).filter((n) => Number.isFinite(n)),
    docker: {
      enabled: envBool('DOCKER_ENABLED', false),
      network: env('DOCKER_NETWORK', 'webfactory')!,
      dbHost: env('DOCKER_DB_HOST', 'postgres')!,
      memoryMb: envInt('DOCKER_MEMORY_MB', 512),
      cpus: Number.parseFloat(env('DOCKER_CPUS', '0.5') ?? '0.5'),
      pidsLimit: envInt('DOCKER_PIDS_LIMIT', 128),
    },
    preview: {
      mode: (env('PREVIEW_MODE', 'docker') as 'docker' | 'local'),
      ttlMinutes: envInt('PREVIEW_TTL_MINUTES', 60),
    },
    cloudflare: {
      enabled: envBool('CLOUDFLARE_ENABLED', false),
      apiToken: env('CF_API_TOKEN', '')!,
      accountId: env('CF_ACCOUNT_ID', '')!,
      tunnelId: env('CF_TUNNEL_ID', '')!,
      zoneId: env('CF_ZONE_ID', '')!,
      baseDomains: envList('CF_BASE_DOMAINS', []),
      requireApproval: envBool('CF_REQUIRE_APPROVAL', true),
    },
    ai: {
      provider: (env('AI_PROVIDER', 'none') as 'none' | 'http'),
      httpEndpoint: env('AI_HTTP_ENDPOINT', '')!,
      httpApiKey: env('AI_HTTP_API_KEY', '')!,
      httpModel: env('AI_HTTP_MODEL', '')!,
    },
  };
  return { ...cfg, ...overrides };
}
