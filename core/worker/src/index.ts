import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { prettyJSON } from 'hono/pretty-json';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';

// Types
import type { Env } from './env.ts';
import type { ModelProvider, ModelTier, RouterConfig, QuotaEntry } from './types';

// Modules
import { ModelRouter } from './router/model-router';
import { QuotaLedger } from './router/quota-ledger';
import { loadProvidersConfig } from './config/providers';
import { loadCapabilitiesConfig } from './config/capabilities';
import { loadToolsConfig } from './config/tools';

// Routes
import { authRoutes } from './routes/auth';
import { chatRoutes } from './routes/chat';
import { agentRoutes } from './routes/agent';
import { connectionRoutes } from './routes/connections';
import { projectRoutes } from './routes/projects';
import { healthRoutes } from './routes/health';
import { improvementsRoutes } from './routes/improvements';
import { leaseRoutes } from './routes/leases';
import { intakeRoutes } from './routes/intake';
import { planningRoutes } from './routes/planning';
import { teamRoutes } from './routes/teams';
import { adminRoutes } from './routes/admin';

// Durable Objects
import { AccountDurableObject } from './durable-objects/account';
import { ProjectDurableObject } from './durable-objects/project';
import { WorkflowDurableObject } from './durable-objects/workflow';

// Workflows
import { ProjectWorkflow } from './workflows/project-workflow';
import { TeamWorkflow } from './workflows/team-workflow';

const app = new Hono<{ Bindings: Env }>();

// Middleware
app.use('*', cors({
  origin: ['http://localhost:5173', 'http://localhost:3000', 'https://oss-work.pages.dev'],
  allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowHeaders: ['Content-Type', 'Authorization', 'X-Session-Token', 'Last-Event-ID'],
  exposeHeaders: ['Content-Type', 'X-Event-ID'],
  credentials: true,
}));

app.use('*', logger());
app.use('*', prettyJSON());

// Global error handler
app.onError((err, c) => {
  console.error(`[ERROR] ${err.message}`, err);
  if (err instanceof HTTPException) {
    return c.json({ error: err.message, code: err.status }, err.status);
  }
  return c.json({ error: 'Internal server error', code: 500 }, 500);
});

// Health check
app.route('/api/v1', healthRoutes);

// Auth routes (Google OAuth, session management)
app.route('/api/v1', authRoutes);

// Chat routes (legacy + new unified)
app.route('/api/v1', chatRoutes);

// Agent/Job routes
app.route('/api/v1/agent', agentRoutes);

// Connection management
app.route('/api/v1/connections', connectionRoutes);

// Project management
app.route('/api/v1/projects', projectRoutes);
app.route('/api/v1/projects', planningRoutes);
app.route('/api/v1/projects', teamRoutes);

// Leases
app.route('/api/v1/leases', leaseRoutes);

// Intake scoring + Gate A preparation
app.route('/api/v1/intake', intakeRoutes);

// Improvements / Self-adaptation
app.route('/api/v1/improvements', improvementsRoutes);

// Admin: manual trigger for the nightly encrypted export
app.route('/api/v1/admin', adminRoutes);

// Static assets (served by Workers Assets)
app.get('*', async (c) => {
  return c.env.ASSETS.fetch(c.req.raw);
});

// WebSocket for local agent link
app.get('/api/v1/agent/link', async (c) => {
  const upgradeHeader = c.req.header('Upgrade');
  if (upgradeHeader !== 'websocket') {
    return c.text('Expected WebSocket upgrade', 400);
  }

  const sessionToken = c.req.header('X-Session-Token') || c.req.query('token');
  if (!sessionToken) {
    return c.text('Session token required', 401);
  }

  // Validate session and get account
  const accountDO = c.env.ACCOUNT_DO.idFromName(sessionToken);
  const accountStub = c.env.ACCOUNT_DO.get(accountDO);

  const validation = await accountStub.validateSession(sessionToken);
  if (!validation.valid) {
    return c.text('Invalid session', 401);
  }

  const webSocketPair = new WebSocketPair();
  const [client, server] = Object.values(webSocketPair);

  // Handle WebSocket in the Account DO
  await accountStub.handleAgentWebSocket(server, validation.accountId);

  return new Response(null, {
    status: 101,
    webSocket: client,
  });
});

// Type exports for Durable Objects
export { AccountDurableObject, ProjectDurableObject, WorkflowDurableObject };
export { ProjectWorkflow, TeamWorkflow };

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response> {
    return app.fetch(request, env, ctx);
  },

  /**
   * Queue consumer for runner jobs.
   *
   * The core never pretends a job ran: dispatchRunnerJob either calls the
   * GitHub Actions API with a repository-scoped token, or records an honest
   * `queued` event explaining what is missing.
   */
  async queue(batch: MessageBatch<import('./services/runner').RunnerJob>, env: Env): Promise<void> {
    const { dispatchRunnerJob } = await import('./services/runner');

    for (const message of batch.messages) {
      try {
        await dispatchRunnerJob(env, message.body);
        message.ack();
      } catch (error) {
        console.error('[queue] runner job failed', error);
        message.retry();
      }
    }
  },

  /**
   * Nightly/periodic maintenance, split by cron:
   *   - "0 2 * * *": the canary suite ΓÇö one tiny task per platform, results
   *     recorded into the conductor health store the live router reads.
   *   - "0 3 * * *": scan the embedded platform registry and persist B7
   *     candidate tracking, including explicit rejection reasons.
   *   - "0 4 * * 1": persist the weekly B7 discovery report.
   *   - "5 0 * * *": the encrypted state export.
   *   - the every-half-hour cron: the watchdog ΓÇö classify active projects
   *     by silence (stalled / zombie / no activity).
   * None of these paths throw: failures are logged with their reason so a
   * broken provider or missing key is visible instead of silent.
   */
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    if (controller.cron === '0 2 * * *') {
      const { runCanarySuite } = await import('./conductor/canary-suite');
      const results = await runCanarySuite(env);
      console.log(
        JSON.stringify({
          event: 'scheduled',
          cron: controller.cron,
          canary: results,
        }),
      );
      return;
    }

    if (controller.cron === '0 3 * * *') {
      const { runDiscoveryScan } = await import('./conductor/discovery-loop');
      const discovery = await runDiscoveryScan(env);
      const { dossiers, ...summary } = discovery;
      console.log(JSON.stringify({ event: 'scheduled', cron: controller.cron, discovery: summary }));
      return;
    }

    if (controller.cron === '0 4 * * 1') {
      const { runWeeklyDiscoveryReport } = await import('./conductor/discovery-loop');
      const report = await runWeeklyDiscoveryReport(env);
      console.log(JSON.stringify({
        event: 'scheduled', cron: controller.cron,
        discovery_report: { generatedAt: report.generatedAt, tracking: report.tracking,
          proposed: report.proposed, dropped: report.dropped, frozen: report.frozen,
          bakeOffsExecuted: report.bakeOffsExecuted },
      }));
      return;
    }

    if (controller.cron === '*/30 * * * *') {
      const { runWatchdog } = await import('./services/watchdog');
      const { drainGovernorQueue } = await import('./services/team-workflows');
      const report = await runWatchdog(env);
      const flagged = report.filter((entry) => entry.activity !== 'active');
      // The same sweep drains teams the governor queued, oldest first.
      const drained = await drainGovernorQueue(env);
      console.log(
        JSON.stringify({
          event: 'scheduled',
          cron: controller.cron,
          watchdog: { scanned: report.length, flagged: flagged.length, entries: flagged },
          governor: drained,
        }),
      );
      return;
    }

    const { runNightlyBackup } = await import('./services/backup');
    const result = await runNightlyBackup(env);
    console.log(
      JSON.stringify({
        event: 'scheduled',
        cron: controller.cron,
        environment: env.ENVIRONMENT,
        backup: result.stored
          ? { stored: true, key: result.key, size_bytes: result.size_bytes, manifest: result.manifest }
          : { stored: false, error: result.error },
      }),
    );
  },
};
