/**
 * Admin routes: the manual trigger for the nightly encrypted export.
 *
 * Access rules:
 *   - development: any valid session may trigger a backup (local testing);
 *   - otherwise: the request must carry X-Backup-Token equal to
 *     BACKUP_TRIGGER_TOKEN, and the route 404s when no token is configured
 *     (an unguarded production trigger is worse than no trigger).
 */

import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Env } from '../env.ts';
import { runNightlyBackup } from '../services/backup';
import { runCanarySuite } from '../conductor/canary-suite';
import { getDiscoveryState, runDiscoveryScan } from '../conductor/discovery-loop';

export const adminRoutes = new Hono<{ Bindings: Env }>();

/**
 * Guards the manual admin triggers: any valid session works in development;
 * outside development the request must carry X-Admin-Token equal to
 * BACKUP_TRIGGER_TOKEN, and the route 404s when no token is configured
 * (an unguarded production trigger is worse than no trigger).
 */
function assertAdmin(c: { env: Env; req: { header(name: string): string | undefined } }): void {
  const env = c.env;
  if (env.ENVIRONMENT === 'development') return;
  const expected = env.BACKUP_TRIGGER_TOKEN;
  if (!expected) {
    throw new HTTPException(404, { message: 'Not found' });
  }
  const presented = c.req.header('X-Admin-Token');
  if (!presented || presented !== expected) {
    throw new HTTPException(401, { message: 'Admin trigger token required' });
  }
}

adminRoutes.post('/backup', async (c) => {
  const env = c.env;
  assertAdmin(c);

  const result = await runNightlyBackup(env);
  if (!result.stored) {
    // Honest failure: the cron and this route both surface the reason.
    throw new HTTPException(503, { message: result.error ?? 'Backup failed' });
  }

  return c.json({
    success: true,
    key: result.key,
    size_bytes: result.size_bytes,
    manifest: result.manifest,
    pruned: result.pruned_count ?? 0,
  });
});

/**
 * Manual trigger for the nightly canary suite. The suite never throws: every
 * provider ends as passed, failed or skipped with its exact reason.
 */
adminRoutes.post('/canary', async (c) => {
  assertAdmin(c);

  const results = await runCanarySuite(c.env);
  const passed = results.filter((r) => r.status === 'passed').length;
  const failed = results.filter((r) => r.status === 'failed').length;
  const skipped = results.filter((r) => r.status === 'skipped').length;

  return c.json({ success: true, passed, failed, skipped, results });
});

/** Guarded B7 report/source inspection and explicit scan trigger. */
adminRoutes.get('/discovery', async (c) => {
  assertAdmin(c);
  return c.json({ success: true, ...(await getDiscoveryState(c.env)) });
});

adminRoutes.post('/discovery/scan', async (c) => {
  assertAdmin(c);
  const scan = await runDiscoveryScan(c.env);
  return c.json({ success: true, scan });
});
