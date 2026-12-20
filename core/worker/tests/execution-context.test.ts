import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import type { Connection, ProjectPlan } from '../src/types';
import { buildSafeExecutionContext } from '../src/planning/execution-context';
import { dispatchRunnerJob } from '../src/services/runner';

function connection(overrides: Partial<Connection> & Pick<Connection, 'platform'>): Connection {
  return {
    id: `${overrides.platform}-1`,
    account_id: 'acc_1',
    method: 'api_key',
    scopes: ['read'],
    status: 'connected',
    created_at: '2025-01-01T00:00:00.000Z',
    ...overrides,
  } as Connection;
}

function plan(rows: Array<{ platform: string; required: boolean; status: string }>): ProjectPlan {
  return {
    connection_plan: {
      project_id: 'proj_1',
      created_at: '2025-01-01T00:00:00.000Z',
      platforms: rows.map((row) => ({
        needs_card: false,
        reason: 'test',
        scopes: [],
        free_tier: 'free',
        ...row,
      })),
    },
  } as unknown as ProjectPlan;
}

function makeEnv(options: {
  connections?: Connection[];
  plan?: ProjectPlan | null;
  owner?: string | null;
  githubToken?: string;
  githubRepo?: string;
  events?: Array<Record<string, unknown>>;
} = {}) {
  const events = options.events ?? [];
  const defaultPlan = plan([{ platform: 'github', required: true, status: 'connected' }]);
  const projectStub = {
    getPlan: async () => ('plan' in options ? options.plan : defaultPlan),
    appendEvent: async (event: Record<string, unknown>) => { events.push(event); },
  };
  const accountStub = {
    getConnections: async () => options.connections ?? [connection({ platform: 'github' })],
  };
  const namespace = (stub: unknown) => ({
    idFromName: (name: string) => name as never,
    get: () => stub,
  });
  const env = {
    DB: {
      prepare: () => ({
        bind: () => ({
          first: async () => (options.owner === null ? null : { account_id: options.owner ?? 'acc_1' }),
        }),
      }),
    },
    PROJECT_DO: namespace(projectStub),
    ACCOUNT_DO: namespace(accountStub),
    GITHUB_ACTIONS_TOKEN: options.githubToken,
    GITHUB_REPO: options.githubRepo,
  } as unknown as Env;
  return { env, events };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('safe execution context', () => {
  it('maps live connections to api, consented_browser, and manual_handoff paths without secrets', async () => {
    const { env } = makeEnv({
      plan: plan([
        { platform: 'github', required: true, status: 'connected' },
        { platform: 'chatgpt', required: true, status: 'connected' },
        { platform: 'linkedin', required: true, status: 'connected' },
      ]),
      connections: [
        connection({ platform: 'github', method: 'oauth_pkce', scopes: ['repo'] }),
        connection({ platform: 'chatgpt', method: 'browser_session' }),
        connection({ platform: 'linkedin', method: 'manual' }),
      ],
    });

    const context = await buildSafeExecutionContext(env, 'proj_1', 'build_new');

    expect(context.platforms.map((row) => row.execution_path)).toEqual([
      'api',
      'consented_browser',
      'manual_handoff',
    ]);
    expect(context.platforms[0].scopes).toEqual(['repo']);
    expect(context.missing_capabilities).toEqual([]);
    expect(JSON.stringify(context)).not.toMatch(/api_key|secret|token|password/i);
  });

  it('reports skipped fallbacks separately from missing required capabilities', async () => {
    const { env } = makeEnv({
      plan: plan([
        { platform: 'github', required: true, status: 'connected' },
        { platform: 'groq', required: true, status: 'skipped' },
        { platform: 'nim', required: true, status: 'not_connected' },
      ]),
      connections: [connection({ platform: 'github' })],
    });

    const context = await buildSafeExecutionContext(env, 'proj_1', 'build_new');

    expect(context.selected_fallbacks).toEqual(['groq']);
    expect(context.platforms[1]).toMatchObject({ status: 'skipped', execution_path: 'unavailable' });
    expect(context.missing_capabilities).toEqual(['nim: No active account connection is available.']);
  });

  it('treats a connected-but-expired row as expired and unavailable', async () => {
    const { env } = makeEnv({
      connections: [connection({ platform: 'github', expires_at: '2020-01-01T00:00:00.000Z' })],
    });

    const context = await buildSafeExecutionContext(env, 'proj_1', 'build_new');

    expect(context.platforms[0]).toMatchObject({ status: 'expired', execution_path: 'unavailable' });
    expect(context.missing_capabilities[0]).toContain('expired');
  });

  it('fails closed when the project has no owner or no frozen plan', async () => {
    await expect(buildSafeExecutionContext(makeEnv({ owner: null }).env, 'proj_1', 'build_new'))
      .rejects.toThrow('has no account owner');
    await expect(buildSafeExecutionContext(makeEnv({ plan: null }).env, 'proj_1', 'build_new'))
      .rejects.toThrow('has no frozen plan');
  });
});

describe('runner dispatch', () => {
  it('records an honest queued event and attaches safe context when GitHub is not configured', async () => {
    const events: Array<Record<string, unknown>> = [];
    const { env } = makeEnv({ events });

    const result = await dispatchRunnerJob(env, {
      type: 'runner_job',
      taskType: 'build_new',
      stage: 'P5',
      projectId: 'proj_1',
      payload: { taskId: 'T-1' },
    });

    expect(result.dispatched).toBe(false);
    expect(result.reason).toBe('no_github_token');
    expect(result.job.payload?.execution_context).toMatchObject({ project_id: 'proj_1', task_type: 'build_new' });
    expect(events).toEqual([expect.objectContaining({ type: 'runner_job', state: 'queued', reason: 'no_github_token' })]);
  });

  it('dispatches known teams as-is and maps unknown teams to generic', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body) as Record<string, unknown>);
      return { ok: true, status: 204, text: async () => '' };
    });
    const { env } = makeEnv({ githubToken: 'gh-test', githubRepo: 'owner/repo' });

    const frontend = await dispatchRunnerJob(env, {
      type: 'runner_job', taskType: 'build_new', stage: 'P5', projectId: 'proj_1',
      payload: { taskId: 'T-1', team: 'frontend', role: 'builder' },
    });
    const unknown = await dispatchRunnerJob(env, {
      type: 'runner_job', taskType: 'build_new', stage: 'P5', projectId: 'proj_1',
      payload: { taskId: 'T-2', team: 'made-up-team' },
    });

    expect(frontend.dispatched).toBe(true);
    expect(unknown.dispatched).toBe(true);
    const inputs = (bodies[0].inputs ?? bodies[1].inputs) as Record<string, string>;
    expect((bodies[0].inputs as Record<string, string>).team).toBe('frontend');
    expect((bodies[0].inputs as Record<string, string>).role).toBe('builder');
    expect((bodies[1].inputs as Record<string, string>).team).toBe('generic');
    expect(inputs.task_type).toBe('build_new');
    expect(JSON.stringify(bodies)).not.toContain('gh-test');
  });

  it('records dispatch_failed when GitHub rejects the workflow dispatch', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 422, text: async () => 'bad ref' }));
    const events: Array<Record<string, unknown>> = [];
    const { env } = makeEnv({ githubToken: 'gh-test', githubRepo: 'owner/repo', events });

    const result = await dispatchRunnerJob(env, {
      type: 'runner_job', taskType: 'build_new', projectId: 'proj_1', payload: { taskId: 'T-1' },
    });

    expect(result).toMatchObject({ dispatched: false, reason: 'github_422' });
    expect(events).toEqual([expect.objectContaining({ state: 'dispatch_failed', reason: 'github_422' })]);
  });
});
