import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPlatform } from '../packages/core/src/platform.js';
import { buildMcpServer } from '../apps/mcp-server/src/server.js';
import { usersRepo, membershipsRepo } from '@webfactory/db';
import type { Principal } from '@webfactory/shared';

const WEBSITE_ID = 'web_01ma2d4jvamk5jpe00xzcc7h94';
const HOSTNAME = 'atlas-restaurant.firstdeploy.cloud';

const platform = createPlatform();
const owner = await usersRepo(platform.pool).findByEmail(platform.config.platformOwnerEmail);
const mems = await membershipsRepo(platform.pool).listForUser(owner!.id);
const principal: Principal = { userId: owner!.id, email: owner!.email, name: owner!.name, role: owner!.role as never, memberships: mems.map((m) => ({ websiteId: m.websiteId, role: m.role as never })) };
const server = buildMcpServer({ platform, auth: { resolvePrincipal: async () => principal } });
const [ct, st] = InMemoryTransport.createLinkedPair(); await server.connect(st);
const client = new Client({ name: 'publish-live', version: '1.0.0' }); await client.connect(ct);
async function call<T = any>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = await client.callTool({ name, arguments: args });
  const data = JSON.parse((r.content as Array<{ text: string }>)[0]!.text);
  if (r.isError) throw new Error(`${name} → ${data.error?.code}: ${data.error?.message}`);
  return data;
}
async function waitOp(opId: string, label: string) {
  let last = '';
  for (let i = 0; i < 60; i++) {
    const o = await call('operation_get', { operation_id: opId });
    const key = `${o.state}:${o.stage}:${o.progress}`;
    if (key !== last) { last = key; console.log(`   [${label}] ${o.state} · ${o.stage} · ${o.progress}% — ${o.message}`); }
    if (['succeeded', 'failed', 'awaiting_approval', 'cancelled'].includes(o.state)) return o;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('timeout');
}
const st0 = await call('website_status', { website_id: WEBSITE_ID });
console.log('deployment before publish:', st0.deployment?.status, 'health', st0.deployment?.health, 'port', st0.port);
const pub = await call('website_publish', { website_id: WEBSITE_ID, hostname: HOSTNAME });
console.log('website_publish →', JSON.stringify({ status: pub.status, operation_id: pub.operation_id, route_id: pub.route_id, approval_required: pub.approval_required }));
if (pub.status !== 'awaiting_approval') throw new Error('expected awaiting_approval');
const appr = await call('website_publish_approve', { operation_id: pub.operation_id, approval_ref: 'user-approved: publish atlas-restaurant.firstdeploy.cloud (chat confirmation)' });
console.log('website_publish_approve →', JSON.stringify({ status: appr.status, operation_id: appr.operation_id }));
const done = await waitOp(appr.operation_id, 'publish');
if (done.state !== 'succeeded') throw new Error('publish failed: ' + JSON.stringify(done.error));
const st1 = await call('website_status', { website_id: WEBSITE_ID });
console.log('website_status → lifecycle:', st1.lifecycle, '| public_url:', st1.public_url, '| routes:', JSON.stringify(st1.routes));
const cf = await call('cloudflare_reconcile', { fix: false });
console.log('reconcile drift entries:', cf.drift.length, cf.drift.slice(0, 3));
await client.close(); await server.close(); await platform.pool.end();
