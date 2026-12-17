import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createPlatform } from '@webfactory/core';
import { apiTokensRepo } from '@webfactory/db';
import type { Principal, Role } from '@webfactory/shared';
import { buildMcpServer } from './server.js';

/**
 * Streamable-HTTP MCP entrypoint for remote OpenBot/Atlas deployments.
 * Auth: `Authorization: Bearer <wf_… api token>` — each request resolves the token's user
 * (role + memberships) and RBAC is enforced per tool against that principal.
 * Bind to localhost and put behind the platform reverse proxy / tunnel in production.
 */
async function main() {
  const platform = createPlatform();
  const port = Number.parseInt(process.env.MCP_HTTP_PORT ?? '4110', 10);
  const host = process.env.MCP_HTTP_HOST ?? '127.0.0.1';
  const tokens = apiTokensRepo(platform.pool);

  const httpServer = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      if (url.pathname === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ status: 'ok', transport: 'streamable-http' })); return; }
      if (url.pathname !== '/mcp') { res.writeHead(404, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'Not found — use POST /mcp' })); return; }
      if (req.method !== 'POST' && req.method !== 'GET' && req.method !== 'DELETE') { res.writeHead(405); res.end(); return; }

      const header = req.headers.authorization ?? '';
      const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
      // Resolve the principal for this request; the MCP server re-resolves on each tool call via the closure below.
      let principal: Principal | null = null;
      if (bearer) {
        const p = await platform.auth.principalFromBearer(bearer);
        if (p) principal = p;
      }
      if (!principal) {
        res.writeHead(401, { 'content-type': 'application/json', 'www-authenticate': 'Bearer realm="openbot-webfactory"' });
        res.end(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Provide Authorization: Bearer <api token>' } }));
        return;
      }
      const requestPrincipal = principal;
      const server = buildMcpServer({ platform, auth: { resolvePrincipal: async () => requestPrincipal } });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => { void transport.close(); void server.close(); });
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (e) {
      if (!res.headersSent) { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: (e as Error).message } })); }
    }
  });

  httpServer.listen(port, host, () => console.error(`[openbot-webfactory-mcp] streamable HTTP on http://${host}:${port}/mcp`));
  void tokens; void (null as unknown as Role);
}

main().catch((e) => { console.error('[openbot-webfactory-mcp] fatal:', e); process.exit(1); });
