import { Hono } from 'hono';
import type { Env } from '../env';
import { getSessionFromRequest } from '../security/session';

type EvidenceEnvelope = {
  id?: string;
  metrics?: { tests_passed?: number; tests_failed?: number; duration_ms?: number };
  [key: string]: unknown;
};

type EvidenceArtifact = { path?: string; sha256?: string; [key: string]: unknown };
type EvidenceMetrics = { tests_passed: number; tests_failed: number; duration_ms: number };
type EvidenceBundle = {
  stage: string;
  artifacts: EvidenceArtifact[];
  envelopes: EvidenceEnvelope[];
  metrics: Partial<EvidenceMetrics>;
  created_at?: string;
  [key: string]: unknown;
};

export const planningRoutes = new Hono<{ Bindings: Env }>();

planningRoutes.post('/:projectId/runner/complete', async (c) => {
  const expectedToken = c.env.RUNNER_CALLBACK_TOKEN;
  if (expectedToken) {
    if (c.req.header('X-Runner-Token') !== expectedToken) {
      return c.json({ error: 'Invalid runner token' }, 401);
    }
  } else if (!(await getSessionFromRequest(c))) {
    return c.json({ error: 'Authentication required' }, 401);
  }

  let body: {
    decision?: 'continue' | 'cancel';
    stage?: string;
    evidence?: EvidenceBundle;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Request body must be valid JSON' }, 400);
  }

  const stage = body.stage;
  if (typeof stage !== 'string' || !/^P(?:[0-9]|1[0-2])$/.test(stage)) {
    return c.json({ error: 'A valid stage is required' }, 422);
  }
  if (body.decision !== 'continue' && body.decision !== 'cancel') {
    return c.json({ error: 'Decision must be continue or cancel' }, 422);
  }
  const projectId = c.req.param('projectId');
  if (body.decision === 'cancel') {
    const workflowEventSent = await sendWorkflowEvent(c.env, projectId, {
      decision: 'cancel',
      stage,
      passed: false,
    });
    return c.json({ accepted: true, stage, decision: 'cancel', workflow_event_sent: workflowEventSent });
  }

  if (!isEvidenceBundle(body.evidence)) {
    return c.json({ error: 'Evidence is required to continue' }, 422);
  }
  if (body.evidence.stage !== stage) {
    return c.json({ error: 'Evidence stage does not match callback stage' }, 422);
  }

  const projectStub = c.env.PROJECT_DO.get(c.env.PROJECT_DO.idFromName(projectId));
  const state = await projectStub.getState();
  const previous = state?.evidence_bundles?.[stage] as EvidenceBundle | undefined;
  const merged = previous ? mergeEvidence(previous, body.evidence) : body.evidence;
  await projectStub.addEvidenceBundle(stage, merged);

  const passed = merged.envelopes.every((envelope) => envelope.status !== 'failed');
  const workflowEventSent = await sendWorkflowEvent(c.env, projectId, {
    decision: 'continue',
    stage,
    passed,
  });
  return c.json({ accepted: true, stage, decision: 'continue', workflow_event_sent: workflowEventSent });
});

async function sendWorkflowEvent(
  env: Env,
  projectId: string,
  payload: { decision: 'continue' | 'cancel'; stage: string; passed: boolean },
): Promise<boolean> {
  const extendedEnv = env as Env & {
    PROJECT_WORKFLOW?: {
      get: (instanceId: string) => Promise<{ sendEvent: (event: { type: string; payload: unknown }) => Promise<void> }>;
    };
  };
  const workflow = extendedEnv.PROJECT_WORKFLOW;
  if (!workflow || typeof workflow.get !== 'function') return false;

  const instanceId = await env.CACHE_KV.get(`workflow:project:${projectId}`);
  if (!instanceId) return false;
  try {
    const instance = await workflow.get(instanceId);
    await instance.sendEvent({ type: `runner:complete:${projectId}`, payload });
    return true;
  } catch {
    return false;
  }
}

function isEvidenceBundle(value: unknown): value is EvidenceBundle {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const bundle = value as Partial<EvidenceBundle>;
  return typeof bundle.stage === 'string' && Array.isArray(bundle.artifacts) &&
    Array.isArray(bundle.envelopes) && Boolean(bundle.metrics) &&
    typeof bundle.metrics === 'object';
}

function mergeEvidence(previous: EvidenceBundle, incoming: EvidenceBundle): EvidenceBundle {
  const envelopes = new Map<string, EvidenceEnvelope>();
  for (const envelope of [...previous.envelopes, ...incoming.envelopes]) {
    const key = envelope.id || JSON.stringify(envelope);
    if (!envelopes.has(key)) envelopes.set(key, envelope);
  }

  const artifacts = new Map<string, EvidenceArtifact>();
  for (const artifact of [...previous.artifacts, ...incoming.artifacts]) {
    const key = artifact.path || artifact.sha256 || JSON.stringify(artifact);
    if (!artifacts.has(key)) artifacts.set(key, artifact);
  }

  const uniqueEnvelopes = [...envelopes.values()];
  const metrics: EvidenceMetrics = uniqueEnvelopes.reduce<EvidenceMetrics>(
    (sum, envelope) => ({
      tests_passed: sum.tests_passed + (envelope.metrics?.tests_passed ?? 0),
      tests_failed: sum.tests_failed + (envelope.metrics?.tests_failed ?? 0),
      duration_ms: sum.duration_ms + (envelope.metrics?.duration_ms ?? 0),
    }),
    { tests_passed: 0, tests_failed: 0, duration_ms: 0 },
  );

  return {
    ...incoming,
    artifacts: [...artifacts.values()],
    envelopes: uniqueEnvelopes,
    metrics,
  };
}
