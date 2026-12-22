import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { agentRoutes } from '../src/routes/agent';
import type { Env } from '../src/env.ts';

interface DispatchedTask {
  task_id: string;
  platform: string;
  goal: string;
  actions: unknown[];
  budgets: { max_actions: number; max_wait_minutes: number; max_actions_per_day: number };
}

function makeEnv(options: { connected?: boolean; storedTask?: Record<string, unknown> | null } = {}) {
  const kv = new Map<string, string>();
  const store = {
    async get(key: string, type?: 'json') {
      const value = kv.get(key);
      if (value === undefined) return null;
      return type === 'json' ? JSON.parse(value) : value;
    },
    async put(key: string, value: string) { kv.set(key, value); },
    async delete(key: string) { kv.delete(key); },
  };
  void store.put('session:test-token', JSON.stringify({ accountId: 'acc_1' }));

  const dispatched: Array<{ accountId: string; task: DispatchedTask }> = [];
  const getCalls: Array<{ accountId: string; taskId: string }> = [];
  const accountStub = {
    dispatchBrowserTask: async (accountId: string, task: DispatchedTask) => {
      dispatched.push({ accountId, task });
      return options.connected ?? true;
    },
    getBrowserTask: async (accountId: string, taskId: string) => {
      getCalls.push({ accountId, taskId });
      return options.storedTask ?? null;
    },
  };
  const env = {
    CACHE_KV: store,
    ACCOUNT_DO: {
      idFromName: (name: string) => name as never,
      get: () => accountStub,
    },
  } as unknown as Env;
  return { env, dispatched, getCalls };
}

function app(env: Env) {
  const router = new Hono<{ Bindings: Env }>();
  router.route('/agent', agentRoutes);
  return router;
}

const auth = { 'X-Session-Token': 'test-token' };

function post(env: Env, body: unknown, headers: Record<string, string> = auth) {
  return app(env).fetch(new Request('http://localhost/agent/browser-task', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  }), env);
}

function get(env: Env, taskId: string, headers: Record<string, string> = auth) {
  return app(env).fetch(new Request(`http://localhost/agent/browser-task/${taskId}`, { headers }), env);
}

describe('agent browser-task endpoint', () => {
  it('requires authentication', async () => {
    const { env, dispatched } = makeEnv();
    const res = await post(env, { platform: 'github', goal: 'open', actions: [{ action_type: 'screenshot' }] }, {});
    expect(res.status).toBe(401);
    expect(dispatched).toEqual([]);
  });

  it('dispatches a bounded task to the account DO with awaiting_local_approval state', async () => {
    const { env, dispatched } = makeEnv();
    const actions = [
      { action_type: 'navigate', url: 'https://example.com/' },
      { action_type: 'click', selector: '#go' },
      { action_type: 'type', selector: '#q', value: 'hello' },
      { action_type: 'wait', wait_ms: 250 },
    ];
    const res = await post(env, { platform: 'example', goal: 'Search', actions });
    const body = (await res.json()) as { task_id: string; status: string };

    expect(res.status).toBe(202);
    expect(body.status).toBe('awaiting_local_approval');
    expect(body.task_id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0].accountId).toBe('acc_1');
    expect(dispatched[0].task.task_id).toBe(body.task_id);
    expect(dispatched[0].task.budgets).toEqual({
      max_actions: actions.length,
      max_wait_minutes: 10,
      max_actions_per_day: 100,
    });
  });

  it('returns 503 honestly when the local agent is not connected', async () => {
    const { env } = makeEnv({ connected: false });
    const res = await post(env, {
      platform: 'example', goal: 'Open',
      actions: [{ action_type: 'navigate', url: 'https://example.com/' }],
    });
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('not connected');
  });

  it('returns 503 when this worker does not expose browser task dispatch', async () => {
    const { env } = makeEnv();
    const incompleteEnv = {
      ...env,
      ACCOUNT_DO: { idFromName: () => 'account', get: () => ({}) },
    } as unknown as Env;
    const res = await post(incompleteEnv, {
      platform: 'example', goal: 'Open',
      actions: [{ action_type: 'navigate', url: 'https://example.com/' }],
    });
    expect(res.status).toBe(503);
  });

  it('returns 503 when a Durable Object RPC stub exposes but does not implement dispatch', async () => {
    const { env } = makeEnv();
    const incompleteEnv = {
      ...env,
      ACCOUNT_DO: {
        idFromName: () => 'account',
        get: () => ({
          dispatchBrowserTask: async () => {
            throw new TypeError('The RPC receiver does not implement the method');
          },
        }),
      },
    } as unknown as Env;
    const res = await post(incompleteEnv, {
      platform: 'example', goal: 'Open',
      actions: [{ action_type: 'navigate', url: 'https://example.com/' }],
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: 'Browser task dispatch is unavailable on this worker' });
  });

  it.each([
    ['unsupported action', { platform: 'example', goal: 'x', actions: [{ action_type: 'eval', selector: '#a' }] }],
    ['non-http navigation', { platform: 'example', goal: 'x', actions: [{ action_type: 'navigate', url: 'file:///etc/passwd' }] }],
    ['click without selector', { platform: 'example', goal: 'x', actions: [{ action_type: 'click' }] }],
    ['type without value', { platform: 'example', goal: 'x', actions: [{ action_type: 'type', selector: '#q' }] }],
    ['payment selector', { platform: 'example', goal: 'x', actions: [{ action_type: 'click', selector: '#pay-checkout' }] }],
    ['invalid platform', { platform: 'bad platform!', goal: 'x', actions: [{ action_type: 'screenshot' }] }],
    ['too many actions', { platform: 'example', goal: 'x', actions: Array.from({ length: 51 }, () => ({ action_type: 'wait', wait_ms: 1 })) }],
    ['non-string selector', { platform: 'example', goal: 'x', actions: [{ action_type: 'click', selector: 42 }] }],
  ])('rejects %s before dispatch', async (_name, body) => {
    const { env, dispatched } = makeEnv();
    const res = await post(env, body);
    expect(res.status).toBe(400);
    expect(dispatched).toEqual([]);
  });

  it('reads back a stored task and 404s for unknown tasks', async () => {
    const taskId = '11111111-2222-3333-4444-555555555555';
    const stored = { task_id: taskId, status: 'running' };
    const { env, getCalls } = makeEnv({ storedTask: stored });
    const res = await get(env, taskId);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(stored);
    expect(getCalls).toEqual([{ accountId: 'acc_1', taskId }]);

    const missing = makeEnv({ storedTask: null });
    const notFound = await get(missing.env, taskId);
    expect(notFound.status).toBe(404);
  });

  it('rejects a malformed task id on read', async () => {
    const { env } = makeEnv();
    expect((await get(env, 'not-a-uuid')).status).toBe(400);
  });

  it('returns 503 when a Durable Object RPC stub cannot read browser tasks', async () => {
    const { env } = makeEnv();
    const incompleteEnv = {
      ...env,
      ACCOUNT_DO: {
        idFromName: () => 'account',
        get: () => ({
          getBrowserTask: async () => {
            throw new TypeError('The RPC receiver does not implement the method');
          },
        }),
      },
    } as unknown as Env;
    const res = await get(incompleteEnv, '11111111-2222-3333-4444-555555555555');
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: 'Browser task lookup is unavailable on this worker' });
  });
});
