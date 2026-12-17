/**
 * Shared API/MCP envelope types (PRD §5.1).
 */

export interface ResultLinks {
  preview?: string;
  public?: string;
  admin?: string;
  logs?: string;
  dashboard?: string;
  [key: string]: string | undefined;
}

export interface OperationRef {
  operation_id: string;
  status: string;
  stage: string;
  progress: number;
  message: string;
  website_id?: string;
  links?: ResultLinks;
  result?: unknown;
  error?: { code: string; message: string } | null;
  created_at?: string;
  finished_at?: string | null;
  approval_required?: boolean;
}

export interface McpToolResultEnvelope extends OperationRef {
  /** Present when the call completed synchronously. */
  data?: unknown;
  warnings?: Array<{ code: string; message: string; path?: string; options?: string[] }>;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
  requestId?: string;
}

export interface Principal {
  userId: string;
  email: string;
  name: string;
  role: import('./rbac.js').Role;
  /** When authenticated through an MCP/API token, the token's id. */
  tokenId?: string;
  /** Website ids the principal is a member of. */
  memberships?: Array<{ websiteId: string; role: import('./rbac.js').Role }>;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface DashboardStats {
  websites: { total: number; healthy: number; published: number; draft: number; failed: number };
  deployments: { active: number; healthy: number; failed: number };
  operations: { running: number; failedRecently: number; recentCount: number };
  ports: { total: number; allocated: number; reservedConfig: number; free: number; utilizationPct: number };
  routes: { active: number; pendingApproval: number; failed: number };
  recentWebsites: Array<{
    id: string;
    name: string;
    slug: string;
    status: string;
    type: string;
    updatedAt: string;
    port: number | null;
    hostname: string | null;
  }>;
  recentOperations: Array<{
    id: string;
    kind: string;
    status: string;
    stage: string;
    progress: number;
    websiteId: string | null;
    websiteName?: string | null;
    createdAt: string;
    finishedAt: string | null;
  }>;
  counts: { templates: number; components: number; modules: number; schemas: number };
}
