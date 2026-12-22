import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Env } from '../env.ts';
import type { ProjectSpec } from '../types';
import {
  applyAnswers,
  draftSpecFromMessage,
  scoreSpec,
  type IntakeResult,
} from '../intake/scorer';
import { createProjectRecord, startProjectWorkflow } from '../services/projects';

export const intakeRoutes = new Hono<{ Bindings: Env }>();

interface IntakeRequest {
  message?: string;
  spec?: Partial<ProjectSpec>;
  answers?: Record<string, string | string[]>;
  round?: number;
}

/**
 * Scores a first message (or a partial spec) against the completeness
 * checklist. At 85+ the project is created immediately; below that the
 * response carries up to three questions for the missing items.
 */
intakeRoutes.post('/', async (c) => {
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const body = await c.req.json() as IntakeRequest;
  if (!body.message && !body.spec) {
    throw new HTTPException(400, { message: 'message or spec is required' });
  }

  const round = Math.max(0, Math.min(3, body.round ?? 0));
  let spec = body.spec
    ? draftSpecFromMessage(body.spec.goal ?? '', body.spec)
    : draftSpecFromMessage(body.message ?? '');

  if (body.answers) {
    spec = applyAnswers(spec, body.answers);
  }

  const result: IntakeResult = scoreSpec(spec, round);

  if (result.decision === 'start') {
    const project = await createProjectRecord(c.env, session.accountId, spec);

    // A first message that is already complete starts work immediately.
    // Anything that went through questions or an explicit spec card must be
    // approved at Gate A before the workflow is allowed to start.
    const isFirstPass = !body.answers && round === 0 && !body.spec;
    if (isFirstPass) {
      const workflowInstanceId = await startProjectWorkflow(c.env, project, spec);
      return c.json({
        ...result,
        spec,
        project_id: project.id,
        requires_gate_a: false,
        workflow_instance_id: workflowInstanceId,
      });
    }

    await c.env.DB.prepare('UPDATE projects SET state = ?, updated_at = ? WHERE id = ?')
      .bind('spec_review', new Date().toISOString(), project.id)
      .run();

    return c.json({
      ...result,
      spec,
      project_id: project.id,
      requires_gate_a: true,
      workflow_instance_id: null,
    });
  }

  return c.json({ ...result, spec, project_id: null });
});

// Re-score an existing spec after the user edits it in the Gate A card.
intakeRoutes.post('/score', async (c) => {
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const body = await c.req.json() as { spec: ProjectSpec; round?: number };
  if (!body.spec) {
    throw new HTTPException(400, { message: 'spec is required' });
  }

  const result = scoreSpec(body.spec, Math.max(0, Math.min(3, body.round ?? 0)));
  return c.json(result);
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
    const { payload } = await (await import('jose')).jwtVerify(
      token,
      new TextEncoder().encode(c.env.JWT_SECRET),
    );
    return payload;
  } catch {
    const sessionData = await c.env.CACHE_KV.get(`session:${token}`, 'json');
    return sessionData;
  }
}
