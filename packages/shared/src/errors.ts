/**
 * Structured domain errors shared by API, MCP server and services.
 * Each error carries a machine code and the HTTP status to use when surfaced.
 */

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'CONFLICT'
  | 'IDEMPOTENCY_CONFLICT'
  | 'PORT_EXHAUSTED'
  | 'PORT_CONFLICT'
  | 'BLUEPRINT_INVALID'
  | 'BLUEPRINT_CONFLICT'
  | 'GENERATION_FAILED'
  | 'BUILD_FAILED'
  | 'HEALTH_CHECK_FAILED'
  | 'DEPLOYMENT_FAILED'
  | 'DOCKER_UNAVAILABLE'
  | 'DOCKER_ERROR'
  | 'DATABASE_ERROR'
  | 'MIGRATION_FAILED'
  | 'DESTRUCTIVE_MIGRATION_REQUIRES_APPROVAL'
  | 'APPROVAL_REQUIRED'
  | 'NOT_PUBLISHED'
  | 'CLOUDFLARE_ERROR'
  | 'HOSTNAME_INVALID'
  | 'HOSTNAME_TAKEN'
  | 'PREVIEW_EXPIRED'
  | 'PREVIEW_FAILED'
  | 'OPERATION_CONFLICT'
  | 'UNSUPPORTED_HOST'
  | 'INTERNAL_ERROR';

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, status = 400, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.details = details;
  }

  toJSON(): { code: ErrorCode; message: string; details?: unknown } {
    return { code: this.code, message: this.message, ...(this.details !== undefined ? { details: this.details } : {}) };
  }
}

export const notFound = (what: string, id?: string) =>
  new AppError('NOT_FOUND', id ? `${what} '${id}' was not found` : `${what} was not found`, 404);

export const validationError = (message: string, details?: unknown) =>
  new AppError('VALIDATION_ERROR', message, 422, details);

export const unauthorized = (message = 'Authentication required') => new AppError('UNAUTHORIZED', message, 401);

export const forbidden = (message = 'You do not have permission to perform this action') =>
  new AppError('FORBIDDEN', message, 403);

export const conflict = (message: string, details?: unknown) => new AppError('CONFLICT', message, 409, details);

export const internalError = (message = 'Unexpected internal error', details?: unknown) =>
  new AppError('INTERNAL_ERROR', message, 500, details);

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}

/** Normalize any thrown value into an AppError (never leaking stack/secret material). */
export function toAppError(e: unknown): AppError {
  if (e instanceof AppError) return e;
  const message = e instanceof Error ? e.message : String(e);
  return new AppError('INTERNAL_ERROR', message || 'Unexpected error', 500);
}

/** Deep-redact values whose key looks like a secret (defensive logging helper). */
const SECRET_KEY = /(secret|token|password|passwd|api[_-]?key|authorization|cookie|credential|private[_-]?key|database[_\s-]?url|connection[_\s-]?string|session[_\s-]?secret)/i;
export function redact<T>(value: T): T {
  return redactInner(value, 0) as T;
}
function redactInner(value: unknown, depth: number): unknown {
  if (depth > 12) return '[truncated]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactString(value);
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redactInner(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY.test(k) && typeof v === 'string' && v.length > 0) {
      out[k] = '[redacted]';
    } else if (SECRET_KEY.test(k) && v && typeof v === 'object') {
      out[k] = '[redacted]';
    } else {
      out[k] = redactInner(v, depth + 1);
    }
  }
  return out;
}

/** Redact credential material embedded in free text (connection strings, bearer tokens, cf tokens). */
export function redactString(s: string): string {
  return s
    .replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s/]+@/gi, '$1[redacted]@')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g, '$1[redacted]')
    .replace(/\b(CF_API_TOKEN|CF_TUNNEL_TOKEN|CLOUDFLARE_[A-Z_]*(?:TOKEN|KEY|SECRET)|SESSION_SECRET|API_TOKEN|AUTH_TOKEN)=([^\s]+)/g, '$1=[redacted]')
    .replace(/([?&](?:token|api_key|apikey|key|password|secret)=)[^&\s]+/gi, '$1[redacted]');
}

/** Convert an arbitrary payload to a redacted log-safe object. */
export function sanitizeForLog(value: unknown): unknown {
  return redact(value);
}
