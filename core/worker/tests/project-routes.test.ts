import { describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { projectRoutes } from '../src/routes/projects';
import type { Env } from '../src/env';

/**
 * Route-level tests for the plan, contract-file and connect-step endpoints.
 * D1, the project Durable Object, R2 and the workflow binding are stubbed; the
 * point is the contract of each route, not storage internals.
 */

interface Fixture {
  project: { id: string; state: string } | null;
  plan: unknown;
  planJson: string | null;
  connections: Array<{ platform: string; required: number; status: string }>;
  artifacts: string[];
  r2: Record<string, { body: string; contentType: string }>;
  events: Array<{ type: string; payload: unknown }>;
}

function setup(fixture: Partial<Fixture> = {}) {
  const state: Fixture = {
    project: { id: 'p1', state: 'connections' },
    plan: null,
    planJson: null,
    connections: [],
    artifacts: [],
    r2: {},
    events: [],
    ...fixture,
  };

  const kv = new Map<string, unknown>([
    ['session:test', { accountId: 'acc_1' }],
    ['workflow:project:p1', 'wf_1'],
  ]);

  const db = {
    prepare: vi.fn((sql: string) => ({
      bind: vi.fn((...args: unknown[]) => ({
        first: async () => {
          if (sql.includes('SELECT id, state FROM projects')) return state.project;
          if (sql.includes('SELECT id FROM projects')) return state.project ? { id: state.project.id } : null;
          if (sql.includes('SELECT plan_json')) return state.planJson ? { plan_json: state.planJson } : null;
          if (sql.includes('SELECT kind FROM artifacts')) {
            const kind = state.artifacts.find((entry) => args.includes(entry));
            return kind ? { kind } : null;
          }
          return null;
        },
        all: async () => ({ results: state.connections }),
        run: async () => {
          if (sql.includes('UPDATE projects SET state')) {
            state.project = { ...(state.project ?? { id: 'p1' }), state: String(args[0]) };
          }
          return { success: true };
        },
      })),
    })),
  };

  const env = {
    CACHE_KV: {
      get: async (key: string) => kv.get(key) ?? null,
      put: async (key: string, value: unknown) => { kv.set(key, value); },
      delete: async (key: string) => { kv.delete(key); },
    },
    DB: db,
    PROJECT_DO: {
      idFromName: () => 'do',
      get: () => ({ getPlan: async () => state.plan }),
    },
    PROJECT_WORKFLOW: {
      get: async () => ({ sendEvent: async (event: { type: string; payload: unknown }) => { state.events.push(event); } }),
    },
    ARTIFACTS_BUCKET: {
      get: async (key: string) => {
        const match = Object.entries(state.r2).find(([suffix]) => key.endsWith(suffix));
        return match ? { body: match[1].body, httpMetadata: { contentType: match[1].contentType } } : null;
      },
    },
  } as unknown as Env;

  const app = new Hono<{ Bindings: Env }>();
  app.route('/api/v1/projects', projectRoutes);

  const call = (method: string, path: string, body?: unknown) => app.fetch(
    new Request(`http://localhost/api/v1/projects${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Session-Token': 'test' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
  );

  return { call, state };
}

describe('GET /:projectId/plan', () => {
  it('returns 404 while the plan is not ready', async () => {
    const { call } = setup();
    const response = await call('GET', '/p1/plan');
    expect(response.status).toBe(404);
  });

  it('serves the plan from the Durable Object', async () => {
    const { call } = setup({ plan: { project_id: 'p1', tasks: [{ id: 'T-1' }] } });
    const response = await call('GET', '/p1/plan');
    expect(response.status).toBe(200);
    expect((await response.json()).plan.tasks).toHaveLength(1);
  });

  it('falls back to the D1 mirror when the DO has no plan', async () => {
    const { call } = setup({ planJson: JSON.stringify({ project_id: 'p1', tasks: [] }) });
    const response = await call('GET', '/p1/plan');
    expect(response.status).toBe(200);
    expect((await response.json()).plan.project_id).toBe('p1');
  });
});

describe('GET /:projectId/plan/file/:name', () => {
  it('rejects a path-like name', async () => {
    const { call } = setup();
    const response = await call('GET', '/p1/plan/file/spec%20bad');
    expect(response.status).toBe(400);
  });

  it('refuses a file the artifacts table never recorded', async () => {
    const { call } = setup({ r2: { 'contracts/spec.md': { body: 'x', contentType: 'text/markdown' } } });
    const response = await call('GET', '/p1/plan/file/spec.md');
    expect(response.status).toBe(404);
  });

  it('serves a recorded contract file from R2', async () => {
    const { call } = setup({
      artifacts: ['contracts/spec.md'],
      r2: { 'contracts/spec.md': { body: '# Spec', contentType: 'text/markdown' } },
    });
    const response = await call('GET', '/p1/plan/file/spec.md');
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/markdown');
    expect(await response.text()).toBe('# Spec');
  });
});

describe('POST /:projectId/connections/ready', () => {
  it('refuses while a required platform is unresolved', async () => {
    const { call, state } = setup({
      connections: [{ platform: 'github', required: 1, status: 'not_connected' }],
    });
    const response = await call('POST', '/p1/connections/ready', { skipped: [] });
    expect(response.status).toBe(400);
    expect((await response.json()).unresolved).toEqual(['github']);
    expect(state.events).toHaveLength(0);
  });

  it('starts the build once and is idempotent afterwards', async () => {
    const { call, state } = setup({
      project: { id: 'p1', state: 'connections' },
      connections: [{ platform: 'github', required: 1, status: 'not_connected' }],
    });
    const first = await call('POST', '/p1/connections/ready', { skipped: ['github'] });
    expect(first.status).toBe(200);
    expect((await first.json()).workflow_event_sent).toBe(true);
    expect(state.events).toHaveLength(1);
    expect(state.project!.state).toBe('building');

    const second = await call('POST', '/p1/connections/ready', { skipped: ['github'] });
    expect(second.status).toBe(200);
    expect((await second.json()).already_started).toBe(true);
    expect(state.events).toHaveLength(1);
  });
});
