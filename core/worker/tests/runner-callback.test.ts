import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { planningRoutes } from '../src/routes/planning';
import type { Env } from '../src/env.ts';
import type { Envelope, EvidenceBundle } from '../src/types';

function envelope(overrides: Partial<Envelope> = {}): Envelope {
  return {
    id: 'env-1',
    task_id: 'T-1',
    role: 'builder',
    team: 'backend',
    stage: 'P5',
    status: 'done',
    summary: 'built',
    artifacts: [],
    evidence: [{ command: 'npm test', exit_code: 0, output_excerpt: 'ok' }],
    metrics: { tests_passed: 3, tests_failed: 0, duration_ms: 100 },
    blockers: [],
    next_suggestions: [],
    provider: { provider: 'test', model: 'test', tokens_in: 0, tokens_out: 0 },
    started_at: '2025-01-01T00:00:00.000Z',
    ended_at: '2025-01-01T00:00:01.000Z',
    ...overrides,
  } as Envelope;
}

function bundle(overrides: Partial<EvidenceBundle> = {}): EvidenceBundle {
  return {
    stage: 'P5',
    artifacts: [{ path: 'a.txt', sha256: 'abc', size: 3, type: 'text' }],
    envelopes: [envelope()],
    metrics: { tests_passed: 3, tests_failed: 0, duration_ms: 100 },
    created_at: '2025-01-01T00:00:01.000Z',
    ...overrides,
  } as EvidenceBundle;
}

function makeEnv(options: { previous?: EvidenceBundle } = {}) {
  const kv = new Map<string, string>();
  const added: Array<{ stage: string; bundle: EvidenceBundle }> = [];
  const workflowEvents: Array<{ type: string; payload: unknown }> = [];
  const projectStub = {
    getState: async () => ({
      evidence_bundles: options.previous ? { P5: options.previous } : {},
    }),
    addEvidenceBundle: async (stage: string, value: EvidenceBundle) => {
      added.push({ stage, bundle: value });
    },
  };
  const env = {
    RUNNER_CALLBACK_TOKEN: 'runner-secret',
    CACHE_KV: {
      get: async (key: string) => key === 'workflow:project:proj_1' ? 'workflow-1' : null,
      put: async () => undefined,
      delete: async () => undefined,
    },
    PROJECT_DO: {
      idFromName: (name: string) => name as never,
      get: () => projectStub,
    },
    PROJECT_WORKFLOW: {
      get: async () => ({ sendEvent: async (event: { type: string; payload: unknown }) => { workflowEvents.push(event); } }),
    },
  } as unknown as Env;
  void kv;
  return { env, added, workflowEvents };
}

function app(env: Env) {
  const router = new Hono<{ Bindings: Env }>();
  router.route('/projects', planningRoutes);
  return router;
}

function post(env: Env, body: unknown, token = 'runner-secret') {
  return app(env).fetch(new Request('http://localhost/projects/proj_1/runner/complete', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'X-Runner-Token': token } : {}),
    },
    body: JSON.stringify(body),
  }), env);
}

describe('runner completion callback', () => {
  it('rejects a missing or wrong runner token', async () => {
    const { env, added } = makeEnv();
    expect((await post(env, { decision: 'continue', evidence: bundle() }, '')).status).toBe(401);
    expect((await post(env, { decision: 'continue', evidence: bundle() }, 'wrong')).status).toBe(401);
    expect(added).toEqual([]);
  });

  it('requires evidence to continue', async () => {
    const { env, added } = makeEnv();
    const res = await post(env, { decision: 'continue', stage: 'P5' });
    expect(res.status).toBe(422);
    expect(added).toEqual([]);
  });

  it('rejects evidence for a different stage', async () => {
    const { env, added } = makeEnv();
    const res = await post(env, { decision: 'continue', stage: 'P5', evidence: bundle({ stage: 'P6' }) });
    expect(res.status).toBe(422);
    expect(added).toEqual([]);
  });

  it('accepts an explicit cancel without evidence', async () => {
    const { env, added } = makeEnv();
    const res = await post(env, { decision: 'cancel', stage: 'P5' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ accepted: true, stage: 'P5' });
    expect(added).toEqual([]);
  });

  it('stores valid evidence and accepts the callback', async () => {
    const { env, added, workflowEvents } = makeEnv();
    const res = await post(env, { decision: 'continue', stage: 'P5', task_type: 'build_new', evidence: bundle() });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ accepted: true, stage: 'P5' });
    expect(added).toHaveLength(1);
    expect(added[0].bundle.envelopes).toHaveLength(1);
    expect(workflowEvents).toEqual([{
      type: 'runner:complete:proj_1',
      payload: { decision: 'continue', stage: 'P5', passed: true },
    }]);
  });

  it('merges evidence across callbacks, deduplicating envelopes and artifacts and summing metrics', async () => {
    const previous = bundle({
      artifacts: [{ path: 'a.txt', sha256: 'abc', size: 3, type: 'text' }],
      envelopes: [envelope({ id: 'env-1', metrics: { tests_passed: 3, tests_failed: 0, duration_ms: 100 } })],
      metrics: { tests_passed: 3, tests_failed: 0, duration_ms: 100 },
    });
    const incoming = bundle({
      artifacts: [
        { path: 'a.txt', sha256: 'abc', size: 3, type: 'text' },
        { path: 'b.txt', sha256: 'def', size: 3, type: 'text' },
      ],
      envelopes: [
        envelope({ id: 'env-1' }),
        envelope({
          id: 'env-2', task_id: 'T-2',
          metrics: { tests_passed: 2, tests_failed: 1, duration_ms: 50 },
        }),
      ],
      metrics: { tests_passed: 5, tests_failed: 1, duration_ms: 150 },
    });
    const { env, added } = makeEnv({ previous });

    const res = await post(env, { decision: 'continue', stage: 'P5', evidence: incoming });

    expect(res.status).toBe(200);
    expect(added[0].bundle.envelopes.map((entry) => entry.id)).toEqual(['env-1', 'env-2']);
    expect(added[0].bundle.artifacts.map((artifact) => artifact.path)).toEqual(['a.txt', 'b.txt']);
    expect(added[0].bundle.metrics).toMatchObject({ tests_passed: 5, tests_failed: 1, duration_ms: 150 });
  });

  it('accepts a failed-status envelope as recorded evidence without claiming success upstream', async () => {
    const { env, added, workflowEvents } = makeEnv();
    const failed = bundle({
      envelopes: [envelope({ status: 'failed', evidence: [{ command: 'npm test', exit_code: 1, output_excerpt: 'boom' }] })],
    });
    const res = await post(env, { decision: 'continue', stage: 'P5', evidence: failed });
    // The callback records the evidence; the workflow event carries passed=false.
    expect(res.status).toBe(200);
    expect(added).toHaveLength(1);
    expect(added[0].bundle.envelopes[0].status).toBe('failed');
    expect(workflowEvents[0].payload).toMatchObject({ passed: false });
  });
});
