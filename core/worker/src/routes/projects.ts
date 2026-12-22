import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Env } from '../env.ts';
import type { ProjectSpec, Project, GateDecision } from '../types';
import { createProjectRecord, getProjectWorkflowId, sendWorkflowEvent, startProjectWorkflow } from '../services/projects';

export const projectRoutes = new Hono<{ Bindings: Env }>();

// Create project
projectRoutes.post('/', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const spec = await c.req.json() as ProjectSpec;
  const project = await createProjectRecord(env, session.accountId, spec);

  return c.json({ project });
});

// Get project
projectRoutes.get('/:projectId', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const projectId = c.req.param('projectId');

  const project = await env.DB.prepare(`
    SELECT * FROM projects WHERE id = ? AND account_id = ?
  `).bind(projectId, session.accountId).first();

  if (!project) {
    throw new HTTPException(404, { message: 'Project not found' });
  }

  return c.json({ project });
});

// List projects
projectRoutes.get('/', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const projects = await env.DB.prepare(`
    SELECT * FROM projects WHERE account_id = ? ORDER BY created_at DESC LIMIT 50
  `).bind(session.accountId).all();

  return c.json({ projects: projects.results });
});

// Get project state/events
projectRoutes.get('/:projectId/state', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const projectId = c.req.param('projectId');
  const projectDO = env.PROJECT_DO.idFromName(projectId);
  const projectStub = env.PROJECT_DO.get(projectDO);
  const state = await projectStub.getState();

  return c.json({ state });
});

// Get project events (for replay)
projectRoutes.get('/:projectId/events', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const projectId = c.req.param('projectId');
  const afterId = parseInt(c.req.query('after') || '0', 10);

  const projectDO = env.PROJECT_DO.idFromName(projectId);
  const projectStub = env.PROJECT_DO.get(projectDO);
  const events = await projectStub.getEvents(afterId);

  return c.json({ events });
});

// Approve gate (Gate A or Gate B)
projectRoutes.post('/:projectId/gate', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const projectId = c.req.param('projectId');
  const body = await c.req.json() as { gate: 'A' | 'B'; decision: GateDecision; edits?: any };

  const projectDO = env.PROJECT_DO.idFromName(projectId);
  const projectStub = env.PROJECT_DO.get(projectDO);
  await projectStub.approveGate(body.gate, body.decision);

  if (body.decision === 'edit' && body.edits) {
    // Update spec with edits
    await env.DB.prepare(`
      UPDATE specs SET spec_json = ?, version = version + 1, updated_at = ? WHERE project_id = ?
    `).bind(JSON.stringify(body.edits), new Date().toISOString(), projectId).run();
  }

  let workflowInstanceId: string | null = null;
  let workflowEventSent = false;

  if (body.decision === 'approve' && body.gate === 'A') {
    const specRow = await env.DB.prepare(
      'SELECT spec_json FROM specs WHERE project_id = ?'
    ).bind(projectId).first() as { spec_json?: string } | null;

    await env.DB.prepare('UPDATE projects SET state = ?, updated_at = ? WHERE id = ?')
      .bind('running', new Date().toISOString(), projectId)
      .run();

    if (specRow?.spec_json) {
      const spec = JSON.parse(specRow.spec_json);
      const existingWorkflow = await getProjectWorkflowId(env, projectId);
      if (!existingWorkflow) {
        const projectRow = await env.DB.prepare(
          'SELECT * FROM projects WHERE id = ?'
        ).bind(projectId).first() as any;
        if (projectRow) {
          workflowInstanceId = await startProjectWorkflow(env, projectRow, spec);
        }
      } else {
        workflowEventSent = await sendWorkflowEvent(env, projectId, 'gate:A', { decision: body.decision });
      }
    }
  }

  if (body.decision === 'approve' && body.gate === 'B') {
    workflowEventSent = await sendWorkflowEvent(env, projectId, 'gate:B', { decision: body.decision });
    await env.DB.prepare('UPDATE projects SET state = ?, updated_at = ? WHERE id = ?')
      .bind('released', new Date().toISOString(), projectId)
      .run();
  }

  return c.json({
    success: true,
    gate: body.gate,
    decision: body.decision,
    workflow_instance_id: workflowInstanceId,
    workflow_event_sent: workflowEventSent,
  });
});

// Undo the last completed stage (/undo)
projectRoutes.post('/:projectId/undo', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const projectId = c.req.param('projectId');
  const projectDO = env.PROJECT_DO.idFromName(projectId);
  const projectStub = env.PROJECT_DO.get(projectDO);
  const result = await projectStub.undoStage();

  if (!result) {
    throw new HTTPException(409, { message: 'No stage to undo' });
  }

  return c.json({
    success: true,
    undone: result.undone,
    git_tag: result.git_tag,
    note: 'Project paused; resume explicitly to re-run the stage.',
  });
});

// Answer question
projectRoutes.post('/:projectId/question', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const projectId = c.req.param('projectId');
  const body = await c.req.json() as { question_id: string; answer: string };

  const projectDO = env.PROJECT_DO.idFromName(projectId);
  const projectStub = env.PROJECT_DO.get(projectDO);
  await projectStub.answerQuestion(body.question_id, body.answer);

  return c.json({ success: true });
});

// Get connection plan
projectRoutes.get('/:projectId/connection-plan', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const projectId = c.req.param('projectId');
  const projectDO = env.PROJECT_DO.idFromName(projectId);
  const projectStub = env.PROJECT_DO.get(projectDO);
  const plan = await projectStub.getConnectionPlan();

  return c.json({ plan });
});

// Update project state (internal)
projectRoutes.patch('/:projectId/state', async (c) => {
  const env = c.env;
  // This would be called by workflows/DOs, not directly by clients
  const body = await c.req.json() as Partial<Project>;
  const projectId = c.req.param('projectId');

  await env.DB.prepare(`
    UPDATE projects SET state = ?, updated_at = ? WHERE id = ?
  `).bind(body.state, new Date().toISOString(), projectId).run();

  return c.json({ success: true });
});

// Get artifacts
projectRoutes.get('/:projectId/artifacts', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const projectId = c.req.param('projectId');
  const artifacts = await env.DB.prepare(`
    SELECT * FROM artifacts WHERE project_id = ?
  `).bind(projectId).all();

  return c.json({ artifacts: artifacts.results });
});

// Get evidence bundles
projectRoutes.get('/:projectId/evidence', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const projectId = c.req.param('projectId');
  const evidence = await env.DB.prepare(`
    SELECT * FROM evidence_bundles WHERE project_id = ? ORDER BY stage
  `).bind(projectId).all();

  return c.json({ evidence: evidence.results });
});

async function getSession(c: any): Promise<any | null> {
  const authHeader = c.req.header('Authorization');
  const sessionToken = c.req.header('X-Session-Token') || c.req.query('session');

  let token = sessionToken;
  if (!token && authHeader?.startsWith('Bearer ')) {
    token = authHeader.slice(7);
  }

  if (!token) return null;

  try {
    const { payload } = await (await import('jose')).jwtVerify(token, new TextEncoder().encode(c.env.JWT_SECRET));
    return payload;
  } catch {
    const sessionData = await c.env.CACHE_KV.get(`session:${token}`, 'json');
    return sessionData;
  }
}
