import { randomBytes, randomUUID } from 'node:crypto';

/**
 * Prefixed, URL-safe identifiers for platform entities, e.g. `web_01J...`.
 * Uses a time-ordered base32 (ULID-like) suffix so IDs sort roughly by creation time.
 */
const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

export function ulid(now = Date.now()): string {
  let time = now;
  let timePart = '';
  for (let i = 0; i < 10; i++) {
    timePart = ALPHABET[time % 32] + timePart;
    time = Math.floor(time / 32);
  }
  const bytes = randomBytes(16);
  let randPart = '';
  for (let i = 0; i < 16; i++) {
    randPart += ALPHABET[(bytes[i] ?? 0) % 32];
  }
  return timePart + randPart;
}

export const ID_PREFIX = {
  website: 'web',
  blueprint: 'bp',
  revision: 'rev',
  deployment: 'dep',
  operation: 'op',
  operationEvent: 'ope',
  route: 'rt',
  preview: 'prv',
  user: 'usr',
  session: 'ses',
  membership: 'mem',
  audit: 'aud',
  database: 'db',
  token: 'tok',
  template: 'tpl',
  port: 'prt',
} as const;

export type IdKind = keyof typeof ID_PREFIX;

export function newId(kind: IdKind): string {
  return `${ID_PREFIX[kind]}_${ulid()}`;
}

export function newOpaqueToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function uuid(): string {
  return randomUUID();
}

/** Build a URL-safe slug from a name: lower-case, a-z0-9 and single hyphens. */
export function slugify(input: string): string {
  return (
    input
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .replace(/-{2,}/g, '-')
      .slice(0, 63) || 'site'
  );
}

export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/;
export const RESERVED_SLUGS = new Set(['admin', 'api', 'www', 'mail', 'app', 'dashboard', 'preview', 'static', 'assets', 'health']);
