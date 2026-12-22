import { Hono } from 'hono';
import type { Env } from '../env.ts';
import type { HealthResponse } from '../types';

export const healthRoutes = new Hono<{ Bindings: Env }>();

healthRoutes.get('/health', async (c) => {
  const startTime = Date.now();

  const checks: Record<string, boolean> = {
    database: false,
    kv: false,
    queue: false,
    workflow: false,
    durable_objects: false,
  };

  try {
    // Check D1
    await c.env.DB.prepare('SELECT 1').first();
    checks.database = true;
  } catch {}

  try {
    // Check KV
    await c.env.CACHE_KV.put('health:check', 'ok', { expirationTtl: 60 });
    await c.env.CACHE_KV.get('health:check');
    checks.kv = true;
  } catch {}

  try {
    // Check Queue (just verify binding exists)
    checks.queue = !!c.env.TASK_QUEUE;
  } catch {}

  try {
    // Check Workflow
    checks.workflow = !!c.env.PROJECT_WORKFLOW;
  } catch {}

  try {
    // Check Durable Objects
    const testId = c.env.ACCOUNT_DO.idFromName('health-check');
    const stub = c.env.ACCOUNT_DO.get(testId);
    checks.durable_objects = !!stub;
  } catch {}

  const allHealthy = Object.values(checks).every(v => v);
  const status: HealthResponse['status'] = allHealthy ? 'healthy' :
    Object.values(checks).some(v => v) ? 'degraded' : 'unhealthy';

  const response: HealthResponse = {
    status,
    version: '0.1.0',
    uptime_ms: Date.now() - startTime,
    checks,
  };

  return c.json(response, status === 'healthy' ? 200 : 503);
});

healthRoutes.get('/api/v1/health', async (c) => {
  return c.redirect('/health');
});
