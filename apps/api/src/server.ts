import { buildApiApp } from './app.js';
import { createPlatform, initPlatformSideEffects } from './bootstrap.js';

async function main() {
  const platform = createPlatform();
  const app = await buildApiApp({ platform });
  const stop = await initPlatformSideEffects(platform, app);
  await app.listen({ port: platform.config.apiPort, host: platform.config.apiHost });
  app.log.info(`OpenBot WebFactory API listening on http://${platform.config.apiHost}:${platform.config.apiPort}`);
  const shutdown = async () => { try { await stop(); await app.close(); } finally { process.exit(0); } };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
main().catch((e) => { console.error(e); process.exit(1); });
