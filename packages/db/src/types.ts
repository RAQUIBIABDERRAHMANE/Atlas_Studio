import type { Role } from '@webfactory/shared';

export interface PoolConfig {
  default?: PoolConfig;
  Pool?: PoolConfig;
  connectionString?: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  max?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
  ssl?: boolean | Record<string, unknown>;
  application_name?: string;
  options?: string;
}

export interface QueryResultLike<R = Record<string, unknown>> {
  rows: R[];
  rowCount: number | null;
}

export interface PoolClientLike {
  query<R = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResultLike<R>>;
  release(err?: Error | boolean): void;
}

/** Structural representation of a `pg.Pool` so packages don't need to import `pg` types. */
export interface DbPool {
  query<R = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResultLike<R>>;
  connect(): Promise<PoolClientLike>;
  end(): Promise<void>;
  on(event: 'error', listener: (err: Error) => void): unknown;
}

export type DbRow = Record<string, unknown>;

export interface PlatformConfig {
  nodeEnv: string;
  apiHost: string;
  apiPort: number;
  platformUrl: string;
  /** Add the Secure attribute to the platform session cookie (default: true only when PLATFORM_URL is https). */
  cookieSecure: boolean;
  sessionSecret: string;
  databaseUrl: string;
  provisionDatabaseUrl: string;
  siteDbHost: string;
  siteDbPort: number;
  /** Host used by the control plane to reach a deployed site's published port (127.0.0.1 on the host, host.docker.internal when the API runs in Docker). */
  siteAccessHost: string;
  /** `host` = reach site containers via SITE_ACCESS_HOST:<published port>; `container` = reach them by container name:3000 on the shared docker network (control plane running in Docker). */
  siteAccessMode: 'host' | 'container';
  /** Interface address site containers publish their port on (127.0.0.1 = loopback only; e.g. the LAN IP when a tunnel connector runs on another host). */
  siteBindAddress: string;
  /** Host used in Cloudflare ingress targets (http://<host>:<port>). `localhost` when cloudflared runs on the same host as the sites. */
  publicServiceHost: string;
  siteDbAdminUrl: string | null;
  platformOwnerEmail: string;
  platformOwnerPassword: string;
  workspacesDir: string;
  portRangeStart: number;
  portRangeEnd: number;
  portReserved: number[];
  docker: {
    enabled: boolean;
    network: string;
    dbHost: string;
    memoryMb: number;
    cpus: number;
    pidsLimit: number;
  };
  preview: {
    mode: 'docker' | 'local';
    ttlMinutes: number;
  };
  cloudflare: {
    enabled: boolean;
    apiToken: string;
    accountId: string;
    tunnelId: string;
    zoneId: string;
    baseDomains: string[];
    requireApproval: boolean;
  };
  ai: {
    provider: 'none' | 'http';
    httpEndpoint: string;
    httpApiKey: string;
    httpModel: string;
  };
}

export interface RequestContext {
  requestId: string;
  ip?: string;
  userAgent?: string;
}

export interface Principal {
  userId: string;
  email?: string;
  role: Role;
  name?: string;
  tokenId?: string;
}

export type { Role };
