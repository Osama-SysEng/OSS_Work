import type { Env } from '../env';
import {
  clearTeamQueued,
  countActiveTeamWorkflows,
  listQueuedTeams,
  markTeamQueued,
  shouldThrottle,
  teamWorkflowCap,
} from './governor';

const TTL = 86400 * 7;

function key(projectId: string, team: string): string {
  return `teamworkflow:${projectId}:${team}`;
}

/** Creates the Cloudflare Workflow instance that drives one team triad. */
export async function startTeamWorkflow(
  env: Env,
  projectId: string,
  team: string,
  taskId: string,
): Promise<string | null> {
  const binding = env.TEAM_WORKFLOW;
  if (!binding || typeof binding.create !== 'function') return null;

  // B6 resource governor: cap concurrent team workflows. Teams over the cap
  // are queued durably (taskId preserved) and started by the next drain, so
  // a restart never loses the queue.
  const active = await countActiveTeamWorkflows(env);
  if (shouldThrottle(active, teamWorkflowCap(env))) {
    await markTeamQueued(env, projectId, team, taskId);
    console.log(
      JSON.stringify({ event: 'governor_queued', projectId, team, active, cap: teamWorkflowCap(env) }),
    );
    return null;
  }

  const instance = await binding.create({
    params: { projectId, team, taskId },
  });

  const instanceId = String(instance.id ?? '');
  if (instanceId) {
    await env.CACHE_KV.put(key(projectId, team), instanceId, { expirationTtl: TTL });
    // The team started: it no longer needs the queue.
    await clearTeamQueued(env, projectId, team);
  }
  return instanceId || null;
}

/**
 * Drains the governor queue: starts queued teams while slots are free,
 * oldest first. Called from the periodic cron; safe to call at any time.
 */
export async function drainGovernorQueue(env: Env): Promise<{ started: string[]; remaining: number }> {
  const queued = await listQueuedTeams(env);
  const started: string[] = [];
  let remaining = 0;

  for (const entry of queued) {
    const active = await countActiveTeamWorkflows(env);
    if (shouldThrottle(active, teamWorkflowCap(env))) {
      remaining += 1;
      continue; // leave it queued for the next drain
    }
    const instanceId = await startTeamWorkflow(env, entry.projectId, entry.team, entry.taskId);
    if (instanceId) {
      started.push(`${entry.projectId}:${entry.team}`);
    } else {
      remaining += 1;
    }
  }

  return { started, remaining };
}

export async function getTeamWorkflowId(env: Env, projectId: string, team: string): Promise<string | null> {
  return env.CACHE_KV.get(key(projectId, team));
}

/** Sends evidence or cancellation into a running team workflow. */
export async function sendTeamEvent(
  env: Env,
  projectId: string,
  team: string,
  type: string,
  payload: unknown,
): Promise<boolean> {
  const binding = env.TEAM_WORKFLOW;
  if (!binding || typeof binding.get !== 'function') return false;

  const instanceId = await getTeamWorkflowId(env, projectId, team);
  if (!instanceId) return false;

  try {
    const instance = await binding.get(instanceId);
    await instance.sendEvent({ type, payload });
    return true;
  } catch {
    return false;
  }
}
