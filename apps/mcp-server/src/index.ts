import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createPlatform } from '@webfactory/core';
import { apiTokensRepo, usersRepo } from '@webfactory/db';
import { hashToken, type Principal, type Role } from '@webfactory/shared';
import { buildMcpServer } from './server.js';

/**
 * Stdio MCP entrypoint — how OpenBot/Atlas launches WebFactory locally.
 *
 * Authentication: the process owner configures `MCP_PRINCIPAL_EMAIL` (or `MCP_TOKEN`).
 * - `MCP_TOKEN` (preferred): resolved to the user who created the API token in the dashboard.
 * - `MCP_PRINCIPAL_EMAIL`: resolved to that existing user (default: the platform owner from seed).
 * The principal is fixed for the process lifetime — stdio is a trusted host-local channel.
 */
async function main() {
  const platform = createPlatform();
  const token = process.env.MCP_TOKEN?.trim();
  const email = (process.env.MCP_PRINCIPAL_EMAIL ?? platform.config.platformOwnerEmail).trim();

  async function resolvePrincipal(): Promise<Principal | null> {
    if (token) {
      const found = await apiTokensRepo(platform.pool).findUserByToken(token);
      if (!found) return null;
      const mems = await platform.auth.principalFromBearer(token);
      return mems;
    }
    const user = await usersRepo(platform.pool).findByEmail(email);
    if (!user || user.status !== 'active') return null;
    const mems = await (await import('@webfactory/db')).membershipsRepo(platform.pool).listForUser(user.id);
    return { userId: user.id, email: user.email, name: user.name, role: user.role as Role, memberships: mems.map((m) => ({ websiteId: m.websiteId, role: m.role as Role })) };
  }

  // Validate credentials early so OpenBot gets a clear error instead of silent 401s.
  const probe = await resolvePrincipal();
  if (!probe) {
    console.error(`[openbot-webfactory-mcp] No valid principal: check MCP_TOKEN or MCP_PRINCIPAL_EMAIL (${email})`);
    process.exit(1);
  }
  console.error(`[openbot-webfactory-mcp] stdio ready as ${probe.email} (${probe.role})`);
  void hashToken;

  const server = buildMcpServer({ platform, auth: { resolvePrincipal } });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((e) => { console.error('[openbot-webfactory-mcp] fatal:', e); process.exit(1); });
