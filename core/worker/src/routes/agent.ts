import { Hono } from 'hono';
import type { Env } from '../env';
import { getSessionFromRequest } from '../security/session';

type BrowserAction = {
  action_type: 'navigate' | 'click' | 'type' | 'wait' | 'screenshot';
  url?: string;
  selector?: string;
  value?: string;
  wait_ms?: number;
};

type BrowserTask = {
  task_id: string;
  platform: string;
  goal: string;
  actions: BrowserAction[];
  budgets: {
    max_actions: number;
    max_wait_minutes: number;
    max_actions_per_day: number;
  };
};

const taskIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const platformPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const prohibitedSelector = /(?:pay|checkout|purchase|payment|subscribe|billing|order)[-_ ]?(?:now|button|submit|confirm)?/i;

export const agentRoutes = new Hono<{ Bindings: Env }>();

agentRoutes.post('/browser-task', async (c) => {
  const session = await getSessionFromRequest(c);
  if (!session) return c.json({ error: 'Authentication required' }, 401);

  let body: Record<string, unknown>;
  try {
    body = await c.req.json<Record<string, unknown>>();
  } catch {
    return c.json({ error: 'Request body must be valid JSON' }, 400);
  }

  const { platform, goal, actions } = body;
  if (typeof platform !== 'string' || !platformPattern.test(platform)) {
    return c.json({ error: 'Invalid platform' }, 400);
  }
  if (typeof goal !== 'string' || !goal.trim() || goal.length > 2000) {
    return c.json({ error: 'A bounded goal is required' }, 400);
  }
  if (!Array.isArray(actions) || actions.length < 1 || actions.length > 50) {
    return c.json({ error: 'Actions must contain between 1 and 50 items' }, 400);
  }

  for (const action of actions as unknown[]) {
    const error = validateAction(action);
    if (error) return c.json({ error }, 400);
  }

  const task: BrowserTask = {
    task_id: crypto.randomUUID(),
    platform,
    goal: goal.trim(),
    actions: actions as BrowserAction[],
    budgets: {
      max_actions: actions.length,
      max_wait_minutes: 10,
      max_actions_per_day: 100,
    },
  };

  const accountStub = c.env.ACCOUNT_DO.get(c.env.ACCOUNT_DO.idFromName(session.accountId));
  if (typeof accountStub.dispatchBrowserTask !== 'function') {
    return c.json({ error: 'Browser task dispatch is unavailable on this worker' }, 503);
  }
  let connected: boolean;
  try {
    connected = await accountStub.dispatchBrowserTask(session.accountId, task);
  } catch {
    // Cloudflare RPC stubs expose unknown methods as functions. A `typeof`
    // check alone cannot detect an older DO class that lacks this method.
    return c.json({ error: 'Browser task dispatch is unavailable on this worker' }, 503);
  }
  if (!connected) return c.json({ error: 'Local agent is not connected' }, 503);

  return c.json({ task_id: task.task_id, status: 'awaiting_local_approval' }, 202);
});

agentRoutes.get('/browser-task/:taskId', async (c) => {
  const session = await getSessionFromRequest(c);
  if (!session) return c.json({ error: 'Authentication required' }, 401);

  const taskId = c.req.param('taskId');
  if (!taskIdPattern.test(taskId)) return c.json({ error: 'Invalid task id' }, 400);

  const accountStub = c.env.ACCOUNT_DO.get(c.env.ACCOUNT_DO.idFromName(session.accountId));
  if (typeof accountStub.getBrowserTask !== 'function') {
    return c.json({ error: 'Browser task lookup is unavailable on this worker' }, 503);
  }
  let task: unknown;
  try {
    task = await accountStub.getBrowserTask(session.accountId, taskId);
  } catch {
    return c.json({ error: 'Browser task lookup is unavailable on this worker' }, 503);
  }
  if (!task) return c.json({ error: 'Task not found' }, 404);
  return c.json(task);
});

function validateAction(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'Invalid action';
  const action = value as Record<string, unknown>;
  const type = action.action_type;

  if (type === 'navigate') {
    if (typeof action.url !== 'string') return 'Navigation requires an HTTP(S) URL';
    try {
      const url = new URL(action.url);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'Navigation requires an HTTP(S) URL';
    } catch {
      return 'Navigation requires an HTTP(S) URL';
    }
    return null;
  }
  if (type === 'click' || type === 'type') {
    if (typeof action.selector !== 'string' || !action.selector.trim() || action.selector.length > 500) {
      return `${type} requires a valid selector`;
    }
    if (prohibitedSelector.test(action.selector)) return 'Payment and purchase actions are not allowed';
    if (type === 'type' && (typeof action.value !== 'string' || action.value.length > 5000)) {
      return 'Type action requires a bounded string value';
    }
    return null;
  }
  if (type === 'wait') {
    return typeof action.wait_ms === 'number' && Number.isFinite(action.wait_ms) && action.wait_ms >= 0 && action.wait_ms <= 60000
      ? null
      : 'Wait duration must be between 0 and 60000 milliseconds';
  }
  if (type === 'screenshot') return null;
  return 'Unsupported browser action';
}
