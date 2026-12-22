import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Env } from '../env.ts';
import type { Envelope, MergeReadyReport, ProjectPlan, TriadRun } from '../types';
import { listTriads, recordTeamEvidence, rosterFor, seedTeamRuns } from '../services/triads';
import { startTeamWorkflow, sendTeamEvent } from '../services/team-workflows';

export const teamRoutes = new Hono<{ Bindings: Env }>();

function validateEnvelope(value: unknown): { envelope?: Envelope; issues: string[] } {
  const issues: string[] = [];
  if (!value || typeof value !== 'object') return { issues: ['envelope must be a JSON object'] };

  const envelope = value as Partial<Envelope>;
  if (!envelope.id) issues.push('envelope.id is required');
  if (!envelope.task_id) issues.push('envelope.task_id is required');
  if (!envelope.team) issues.push('envelope.team is required');
  if (envelope.status !== 'done' && envelope.status !== 'blocked' && envelope.status !== 'failed') {
    issues.push('envelope.status must be done, blocked or failed');
  }
  if (!Array.isArray(envelope.evidence) || envelope.evidence.length === 0) {
    issues.push('envelope.evidence must contain at least one command with an exit code');
  } else {
    envelope.evidence.forEach((item, index) => {
      if (!item || typeof item.command !== 'string' || item.command.trim() === '') {
        issues.push(`envelope.evidence[${index}].command is required`);
      }
      if (!item || typeof item.exit_code !== 'number') {
        issues.push(`envelope.evidence[${index}].exit_code must be a number`);
      }
    });
  }
  if (!envelope.metrics || typeof envelope.metrics.tests_passed !== 'number') {
    issues.push('envelope.metrics.tests_passed is required');
  }

  if (issues.length > 0) return { issues };
  return { envelope: envelope as Envelope, issues };
}

teamRoutes.get('/:projectId/teams', async (c) => {
  const session = await getSession(c);
  if (!session) throw new HTTPException(401, { message: 'Authentication required' });

  const projectId = c.req.param('projectId');
  const triads = await listTriads(c.env, projectId);
  const runs = new Map(triads.runs.map((run) => [run.team, run]));

  return c.json({
    required: triads.required,
    teams: triads.graphs.map((graph) => ({
      ...graph,
      roster: triads.rosters.find((roster) => roster.team === graph.id) ?? null,
      run: runs.get(graph.id) ?? null,
    })),
  });
});

teamRoutes.post('/:projectId/teams/:team/run', async (c) => {
  const session = await getSession(c);
  if (!session) throw new HTTPException(401, { message: 'Authentication required' });

  const projectId = c.req.param('projectId');
  const team = c.req.param('team');
  const stub = c.env.PROJECT_DO.get(c.env.PROJECT_DO.idFromName(projectId));
  const plan = (await stub.getPlan()) as ProjectPlan | null;
  if (!plan) throw new HTTPException(409, { message: 'No frozen plan; run POST /plan first' });

  const runs = await seedTeamRuns(c.env, projectId, plan);
  const run = runs.find((entry) => entry.team === team);
  if (!run) throw new HTTPException(404, { message: `Team ${team} is not active in this plan` });

  const instanceId = await startTeamWorkflow(c.env, projectId, team, run.task_id);
  const roster = rosterFor(plan, team);

  return c.json({
    team,
    task_id: run.task_id,
    branch: run.branch,
    workflow_instance_id: instanceId,
    workflow_started: Boolean(instanceId),
    roster,
    state: run.state,
    message: instanceId
      ? 'Team workflow started; submit evidence to /teams/:team/evidence'
      : 'Team workflow binding unavailable; runs stay queued until a runner is connected.',
  });
});

teamRoutes.post('/:projectId/teams/:team/evidence', async (c) => {
  const expectedToken = c.env.RUNNER_CALLBACK_TOKEN;
  const providedToken = c.req.header('X-Runner-Token');

  if (expectedToken) {
    if (providedToken !== expectedToken) {
      throw new HTTPException(401, { message: 'Invalid runner token' });
    }
  } else {
    const session = await getSession(c);
    if (!session) throw new HTTPException(401, { message: 'Authentication required in development' });
  }

  const projectId = c.req.param('projectId');
  const team = c.req.param('team');
  const body = await c.req.json().catch(() => null) as { envelope?: unknown; branch?: string } | null;

  const { envelope, issues } = validateEnvelope(body?.envelope);
  if (!envelope) {
    return c.json(
      {
        accepted: false,
        issues,
        message: 'The core rejects an envelope without evidence. Re-run the commands and resubmit.',
      },
      422,
    );
  }

  let result: Awaited<ReturnType<typeof recordTeamEvidence>>;
  try {
    result = await recordTeamEvidence(c.env, projectId, team, envelope, body?.branch);
  } catch (error) {
    throw new HTTPException(409, { message: error instanceof Error ? error.message : 'Evidence rejected' });
  }

  const workflowEventSent = await sendTeamEvent(
    c.env,
    projectId,
    team,
    `team:evidence:${projectId}:${team}`,
    { envelope_id: envelope.id },
  );

  return c.json({
    accepted: true,
    team,
    state: result.run.state,
    merge_ready: result.report,
    all_ready: result.all_ready,
    workflow_event_sent: workflowEventSent,
  });
});

teamRoutes.get('/:projectId/teams/:team/merge-ready', async (c) => {
  const session = await getSession(c);
  if (!session) throw new HTTPException(401, { message: 'Authentication required' });

  const projectId = c.req.param('projectId');
  const team = c.req.param('team');
  const stub = c.env.PROJECT_DO.get(c.env.PROJECT_DO.idFromName(projectId));
  const run = (await stub.getTriadRun(team)) as TriadRun | null;
  const report = (run?.merge_ready ?? null) as MergeReadyReport | null;

  if (!report) {
    throw new HTTPException(404, { message: 'No merge-ready report yet for this team' });
  }

  return c.json({ team, state: run?.state ?? 'queued', merge_ready: report });
});

async function getSession(c: any): Promise<any | null> {
  const authHeader = c.req.header('Authorization');
  const sessionToken = c.req.header('X-Session-Token') || c.req.query('session');

  let token = sessionToken;
  if (!token && authHeader?.startsWith('Bearer ')) {
    token = authHeader.slice(7);
  }

  if (!token) return null;

  const sessionData = await c.env.CACHE_KV.get(`session:${token}`, 'json');
  if (sessionData) return sessionData;

  try {
    const { payload } = await (await import('jose')).jwtVerify(
      token,
      new TextEncoder().encode(c.env.JWT_SECRET),
    );
    return payload;
  } catch {
    return null;
  }
}
