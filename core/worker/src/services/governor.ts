/**
 * B6: the resource governor.
 *
 * Long unattended runs must not fan out without bound: a project with many
 * teams could start a workflow per team at once and exhaust the free-tier
 * concurrency. The governor caps how many team workflows run at the same
 * time; teams over the cap are queued (with their taskId preserved) and a
 * periodic drain starts them as slots free up.
 *
 * Queued state is durable (KV with TTL), so a restart does not lose the queue.
 */

import type { Env } from '../env';

/** Free-tier friendly default; override with GOVERNOR_MAX_TEAM_WORKFLOWS. */
export const DEFAULT_MAX_TEAM_WORKFLOWS = 4;

const QUEUED_PREFIX = 'governor:queued:';
const QUEUED_TTL = 86400 * 7; // a queued team older than a week is stale

export interface QueuedTeam {
  projectId: string;
  team: string;
  taskId: string;
  queuedAt: string;
}

/** Pure decision: throttle when active count has reached the cap. */
export function shouldThrottle(activeCount: number, cap: number): boolean {
  return activeCount >= cap;
}

/** The effective cap for this deployment. */
export function teamWorkflowCap(env: Env): number {
  const configured = Number(env.GOVERNOR_MAX_TEAM_WORKFLOWS);
  return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_MAX_TEAM_WORKFLOWS;
}

/** Counts live team-workflow markers (KV expiry handles staleness). */
export async function countActiveTeamWorkflows(env: Env): Promise<number> {
  const listing = await env.CACHE_KV.list({ prefix: 'teamworkflow:', limit: 1000 });
  return listing.keys.length;
}

/** Queues a team for the next drain; the taskId travels with the marker. */
export async function markTeamQueued(env: Env, projectId: string, team: string, taskId: string): Promise<void> {
  const marker: QueuedTeam = { projectId, team, taskId, queuedAt: new Date().toISOString() };
  await env.CACHE_KV.put(`${QUEUED_PREFIX}${projectId}:${team}`, JSON.stringify(marker), {
    expirationTtl: QUEUED_TTL,
  });
}

/** Lists everything currently queued. */
export async function listQueuedTeams(env: Env): Promise<QueuedTeam[]> {
  const listing = await env.CACHE_KV.list({ prefix: QUEUED_PREFIX, limit: 1000 });
  const queued: QueuedTeam[] = [];
  for (const key of listing.keys) {
    const value = await env.CACHE_KV.get(key.name, 'json');
    if (value) queued.push(value as QueuedTeam);
  }
  // Oldest first: fairness across projects.
  return queued.sort((a, b) => (a.queuedAt < b.queuedAt ? -1 : 1));
}

/** Removes the queued marker once the team actually started. */
export async function clearTeamQueued(env: Env, projectId: string, team: string): Promise<void> {
  await env.CACHE_KV.delete(`${QUEUED_PREFIX}${projectId}:${team}`);
}
