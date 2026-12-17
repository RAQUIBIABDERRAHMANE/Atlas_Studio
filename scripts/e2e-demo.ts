/**
 * OpenBot WebFactory — end-to-end demonstration (MCP-driven).
 *
 * Drives the MCP server exactly like OpenBot/Atlas would with:
 *   "Create a modern restaurant website called Atlas Restaurant. Use a premium design
 *    with a menu, reservations, customer authentication, and an admin dashboard.
 *    Publish it at atlas-restaurant.my-domain.com."
 *
 * Steps: website_create → validate → generate → preview (poll) → verify preview gateway →
 *        deploy (Docker, poll) → verify live site (home, auth, menu, reservation persisted,
 *        admin listing) → publish request (explicit approval gate) → summary.
 *
 * Run:  npm run e2e:demo        (needs: docker compose up -d postgres, Docker daemon running, seeded DB)
 * Env:  E2E_APPROVE_PUBLISH=true  to also approve publishing (needs real Cloudflare credentials)
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPlatform } from '../packages/core/src/platform.js';
import { buildMcpServer } from '../apps/mcp-server/src/server.js';
import { usersRepo, membershipsRepo, deploymentsRepo, databasesRepo } from '@webfactory/db';
import type { Principal } from '@webfactory/shared';

const PROMPT = 'Create a modern restaurant website called Atlas Restaurant. Use a premium design with a menu, reservations, customer authentication, and an admin dashboard. Publish it at atlas-restaurant.my-domain.com.';
const HOSTNAME = 'atlas-restaurant.my-domain.com';

const platform = createPlatform();
const owner = await usersRepo(platform.pool).findByEmail(platform.config.platformOwnerEmail);
if (!owner) { console.error('Run `npm run db:seed` first.'); process.exit(1); }
const mems = await membershipsRepo(platform.pool).listForUser(owner.id);
const principal: Principal = { userId: owner.id, email: owner.email, name: owner.name, role: owner.role as never, memberships: mems.map((m) => ({ websiteId: m.websiteId, role: m.role as never })) };

const server = buildMcpServer({ platform, auth: { resolvePrincipal: async () => principal } });
const [ct, st] = InMemoryTransport.createLinkedPair();
await server.connect(st);
const client = new Client({ name: 'openbot-atlas-e2e', version: '1.0.0' });
await client.connect(ct);

const results: Array<{ step: string; ok: boolean; detail: string }> = [];
function record(step: string, ok: boolean, detail: string) { results.push({ step, ok, detail }); console.log(`${ok ? '✔' : '✘'} ${step} — ${detail}`); if (!ok) throw new Error(`Step failed: ${step}: ${detail}`); }

async function call<T = any>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = await client.callTool({ name, arguments: args });
  const text = (r.content as Array<{ text: string }>)[0]!.text;
  const data = JSON.parse(text);
  if (r.isError) throw new Error(`${name} → ${data.error?.code}: ${data.error?.message}`);
  return data;
}
async function waitOp(opId: string, label: string, timeoutMs = 12 * 60_000) {
  const start = Date.now(); let last = '';
  for (;;) {
    const o = await call('operation_get', { operation_id: opId });
    const key = `${o.state}:${o.stage}:${o.progress}`;
    if (key !== last) { last = key; console.log(`   [${label}] ${o.state} · ${o.stage} · ${o.progress}% — ${o.message}`); }
    if (['succeeded', 'failed', 'awaiting_approval', 'cancelled'].includes(o.state)) return o;
    if (Date.now() - start > timeoutMs) throw new Error(`${label} timed out`);
    await new Promise((r) => setTimeout(r, 1500));
  }
}

const http = async (url: string, init?: RequestInit) => { try { const res = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) }); return { status: res.status, text: await res.text(), headers: res.headers }; } catch (e) { return { status: 0, text: String(e), headers: new Headers() }; } };

async function main() {
  console.log('\n▶ Atlas request:\n  "' + PROMPT + '"\n');

  // 1. Create website + blueprint from the natural-language request
  const created = await call('website_create', { intent: PROMPT, idempotency_key: `demo-${Date.now()}` });
  const wid = created.website_id as string; const slug = created.slug as string;
  record('1. website_create', created.status === 'created' && created.template_id === 'restaurant-premium', `${wid} · template ${created.template_id} v${created.template_version} · blueprint v${created.blueprint_version} · hostname ${HOSTNAME}`);

  // 2. Validate blueprint + dependency resolution
  const val = await call('website_blueprint_validate', { website_id: wid });
  record('2. blueprint validated', val.status === 'valid', `modules: ${val.planned.modules.join(', ')} · schemas: ${val.planned.schemas.join(', ')} · admin: ${val.planned.adminResources.join(', ')}`);

  // 3. Generate source (frontend + backend + migrations + admin)
  const gen = await call('website_generate', { website_id: wid });
  const genDone = await waitOp(gen.operation_id, 'generate');
  record('3. website_generate', genDone.state === 'succeeded', `revision ${genDone.result?.revision_number} · ${genDone.result?.components?.length} components · ${genDone.result?.modules?.length} modules · migrations applied`);

  // 4. Live preview (protected gateway URL)
  const prev = await call('website_preview_start', { website_id: wid });
  const prevDone = await waitOp(prev.operation_id, 'preview');
  record('4. website_preview_start', prevDone.state === 'succeeded', `preview ready on port ${prevDone.result?.port} · revision ${prevDone.result?.revision} · private URL ${prevDone.result?.url?.slice(0, 60)}…`);
  const prevUrl: string = prevDone.result.url; // absolute (platformUrl + gateway path)
  const gwHome = await http(prevUrl);
  record('5. preview gateway serves the site', gwHome.status === 200 && gwHome.text.includes('A table waiting for you'), `GET gateway home → ${gwHome.status} (${gwHome.text.length} bytes)`);
  const gwApi = await http(prevUrl + 'api/health');
  record('6. preview gateway proxies /api', gwApi.status === 200 && gwApi.text.includes('"status":"ok"'), `GET gateway /api/health → ${gwApi.status}`);
  const badGw = await http(prevUrl.replace(/\/preview\/([^/]+)\/[^/]+\//, '/preview/$1/invalid.token.sig/'));
  record('7. preview gateway rejects bad token', badGw.status === 401, `GET forged preview link → ${badGw.status}`);

  // 8. Deploy to isolated Docker container on an auto-allocated port
  const dep = await call('website_deploy', { website_id: wid, idempotency_key: `demo-deploy-${Date.now()}` });
  const depDone = await waitOp(dep.operation_id, 'deploy');
  const port: number = depDone.result.port; const base = `http://127.0.0.1:${port}`;
  record('8. website_deploy (Docker)', depDone.state === 'succeeded', `deployment ${depDone.result.deployment_id} · port ${port} · healthy`);

  // 9. Verify the deployed website really works
  const home = await http(base + '/');
  record('9. deployed site renders', home.status === 200 && home.text.includes('Atlas Restaurant') && home.text.includes('Reserve a table'), `GET ${base}/ → ${home.status}`);

  // 9a. Auth: first registered user becomes admin; login works; /api/auth/me works
  const email = `demo-${Date.now()}@atlas.test`;
  const reg = await http(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'demo-password-123', name: 'Demo Admin' }) });
  const regData = JSON.parse(reg.text || '{}');
  record('10. customer authentication (register → admin)', reg.status === 201 && regData.user?.role === 'admin', `POST /api/auth/register → ${reg.status} · role ${regData.user?.role}`);
  const cookie = (reg.headers.get('set-cookie') ?? '').split(';')[0];
  const login = await http(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'demo-password-123' }) });
  record('11. authentication (login)', login.status === 200 && (login.headers.get('set-cookie') ?? '').includes('site_session='), `POST /api/auth/login → ${login.status} · session cookie set`);
  const me = await http(base + '/api/auth/me', { headers: { cookie: (login.headers.get('set-cookie') ?? '').split(';')[0] } });
  record('12. session (me)', me.status === 200 && JSON.parse(me.text).user?.email === email, `GET /api/auth/me → ${me.status}`);

  // 9b. Admin: create a menu category + dish, then verify the public menu API
  const authHeaders = { cookie: (login.headers.get('set-cookie') ?? '').split(';')[0], 'Content-Type': 'application/json' };
  const cat = await http(base + '/api/admin/product-categories', { method: 'POST', headers: authHeaders, body: JSON.stringify({ name: 'Mains', slug: 'mains', description: 'Signature plates', sort_order: 1 }) });
  const catId = JSON.parse(cat.text || '{}').item?.id;
  const dish = await http(base + '/api/admin/products', { method: 'POST', headers: authHeaders, body: JSON.stringify({ name: 'Grilled Sea Bass', slug: 'grilled-sea-bass', description: 'Charred lemon, herbs', price_cents: 2800, active: true, featured: true, category_id: catId }) });
  record('13. admin manages the menu', cat.status === 201 && dish.status === 201, `POST admin product-categories → ${cat.status}, products → ${dish.status}`);
  const menu = await http(base + '/api/menu');
  record('14. public menu reads the database', menu.status === 200 && menu.text.includes('Grilled Sea Bass'), `GET /api/menu → ${menu.status} · contains the created dish`);

  // 9c. Reservation form persists (public POST) and appears in the admin API
  const resv = await http(base + '/api/reservations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customer_name: 'Dana Rivera', email: 'dana@example.com', phone: '+15550100', date: '2027-03-14', time: '19:30', party_size: 4, notes: 'Window table' }) });
  const resvId = JSON.parse(resv.text || '{}').reservation?.id;
  record('15. reservation form persists', resv.status === 201 && !!resvId, `POST /api/reservations → ${resv.status} · id ${resvId}`);
  const invalid = await http(base + '/api/reservations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customer_name: '', email: 'bad', date: '2020-01-01', time: '99:99', party_size: 0 }) });
  record('16. reservation validation', invalid.status === 422, `invalid POST → ${invalid.status}`);
  const adminList = await http(base + '/api/admin/reservations?q=Dana', { headers: { cookie: authHeaders.cookie } });
  record('17. admin dashboard lists reservations', adminList.status === 200 && adminList.text.includes('Dana Rivera'), `GET /api/admin/reservations?q=Dana → ${adminList.status}`);
  const anonAdmin = await http(base + '/api/admin/reservations');
  record('18. admin API requires auth', anonAdmin.status === 401, `unauthenticated GET /api/admin/reservations → ${anonAdmin.status}`);

  // 9d. Database tables + isolation
  const dbRec = await databasesRepo(platform.pool).findByWebsite(wid);
  // Connect to the website's own database to inspect its tables (information_schema is per-database).
  const pg = (await import('pg')).default;
  const siteClient = new pg.Client({ connectionString: platform.config.databaseUrl.replace(/\/[^/?]+(\?|$)/, `/${dbRec!.dbName}$1`) });
  await siteClient.connect();
  const tables = await siteClient.query(`SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY 1`);
  const names = tables.rows.map((r) => r.table_name as string);
  const persisted = await siteClient.query(`SELECT count(*)::int AS c FROM reservations`);
  await siteClient.end();
  record('19. isolated website database has the required tables', ['reservations', 'products', 'product_categories', 'site_users', 'site_sessions', 'notifications'].every((t) => names.includes(t)), `db ${dbRec?.dbName} → tables: ${names.join(', ')}`);
  record('20. reservation row exists in the website DB', (persisted.rows[0] as { c: number }).c === 1, `SELECT count(*) FROM ${dbRec?.dbName}.reservations → ${(persisted.rows[0] as { c: number }).c}`);

  // 10. Publishing: explicit approval gate; configure tunnel + DNS on approval
  const pub = await call('website_publish', { website_id: wid, hostname: HOSTNAME });
  const gated = pub.status === 'awaiting_approval' && pub.approval_required === true;
  record('21. website_publish waits for explicit approval', gated, `status ${pub.status} · route ${pub.route_id} · operation ${pub.operation_id}`);
  const statusBefore = await call('website_status', { website_id: wid });
  record('22. not public before approval', statusBefore.public_url === null, `public_url: ${statusBefore.public_url}`);

  if (process.env.E2E_APPROVE_PUBLISH === 'true') {
    const appr = await call('website_publish_approve', { operation_id: pub.operation_id, approval_ref: 'e2e-demo-approval' });
    const apprDone = await waitOp(appr.operation_id, 'publish');
    record('23. website_publish_approve', apprDone.state === 'succeeded', `published at ${apprDone.result?.url}`);
  } else {
    console.log('   ↳ approval step skipped (set E2E_APPROVE_PUBLISH=true with Cloudflare credentials to configure the tunnel + DNS). Route stays pending_approval.');
  }

  // Final summary via MCP
  const finalStatus = await call('website_status', { website_id: wid });
  console.log('\n── Final website_status ──────────────────────────────────────────');
  console.log(JSON.stringify({ website_id: finalStatus.website_id, lifecycle: finalStatus.lifecycle, blueprint_version: finalStatus.blueprint_version, revision: finalStatus.rev?.number, deployment: finalStatus.deployment, port: finalStatus.port, local_url: finalStatus.local_url, public_url: finalStatus.public_url, database: finalStatus.database, pending_routes: finalStatus.routes?.map((r: any) => `${r.hostname} (${r.state})`) }, null, 2));

  const passed = results.filter((r) => r.ok).length;
  console.log(`\nE2E RESULT: ${passed}/${results.length} checks passed — website ${wid} (${slug}).`);
  console.log(JSON.stringify({ e2e: 'ok', website_id: wid, port, checks: results.length }));
}

main()
  .catch((e) => { console.error('\nE2E FAILED:', e instanceof Error ? e.message : e); process.exitCode = 1; })
  .finally(async () => { await client.close().catch(() => undefined); await server.close().catch(() => undefined); await platform.pool.end().catch(() => undefined); });
