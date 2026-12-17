import type { FastifyInstance } from 'fastify';
import type { Platform } from '@webfactory/core';
export { createPlatform } from '@webfactory/core';

/** Periodic + boot-time housekeeping: recover stale operations, expire previews, clean audit on growth. */
export async function initPlatformSideEffects(platform: Platform, app?: FastifyInstance): Promise<() => Promise<void>> {
  const timers: NodeJS.Timeout[] = [];
  const log = (msg: string, extra?: unknown) => (app ? app.log.info(extra ?? {}, msg) : console.log(`[webfactory] ${msg}`, extra ?? ''));
  try {
    const recovered = await platform.operations.recoverStale(300);
    if (recovered > 0) log(`Recovered ${recovered} stale operation(s) from a previous run`);
  } catch (e) { log('Stale operation recovery failed', { error: (e as Error).message }); }
  const cleanup = async () => {
    try {
      const n = await platform.pipeline.cleanupPreviews();
      if (n > 0) log(`Cleaned up ${n} expired preview(s)`);
    } catch (e) { log('Preview cleanup failed', { error: (e as Error).message }); }
  };
  void cleanup();
  timers.push(setInterval(() => { void cleanup(); }, 60_000));
  timers.push(setInterval(() => { void import('@webfactory/db').then(({ sessionsRepo }) => sessionsRepo(platform.pool).cleanupExpired()).catch(() => undefined); }, 60 * 60_000));
  return async () => { for (const t of timers) clearInterval(t); };
}
