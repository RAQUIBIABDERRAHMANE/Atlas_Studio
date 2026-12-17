import { closeAllPools, getPlatformPool } from './pool.js';
import { migrate, resetSchema } from './migrate.js';
import { seed } from './seed.js';
import { loadConfig } from './config.js';

async function main(): Promise<void> {
  const cmd = process.argv[2] ?? 'migrate';
  const cfg = loadConfig();
  const pool = getPlatformPool(cfg);
  try {
    if (cmd === 'migrate') {
      const res = await migrate(pool);
      console.log(JSON.stringify({ command: 'migrate', applied: res.applied, skipped: res.skipped }, null, 2));
    } else if (cmd === 'seed') {
      const res = await seed(pool);
      console.log(JSON.stringify({ command: 'seed', ...res }, null, 2));
    } else if (cmd === 'reset') {
      await resetSchema(pool, cfg);
      const res = await migrate(pool);
      const seeded = await seed(pool);
      console.log(JSON.stringify({ command: 'reset', applied: res.applied, ...seeded }, null, 2));
    } else {
      console.error(`Unknown command: ${cmd}. Use migrate | seed | reset`);
      process.exitCode = 2;
    }
  } finally {
    await closeAllPools();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
