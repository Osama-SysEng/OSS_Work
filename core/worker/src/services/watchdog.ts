/**
 * B6: the watchdog.
 *
 * Long runs need someone watching for silence. The watchdog scans active
 * projects, finds the timestamp of their most recent event (events are
 * mirrored into D1 by the project DO), and classifies each:
 *
 *   active       ΓÇö recent activity
 *   stalled      ΓÇö no event for the stalled threshold (default 30 min)
 *   zombie       ΓÇö no event for the zombie threshold (default 6 h)
 *   no_activity  ΓÇö the project never emitted an event
 *
 * The watchdog reports; it never mutates project state on its own. Turning a
 * stalled project into an action (retry, pause, notify) is a policy decision
 * that belongs to the caller, so the watchdog stays a pure observer.
 */

import type { Env } from '../env';

export interface StalenessThresholds {
  stalledAfterMs: number;
  zombieAfterMs: number;
}

/** 30 minutes of silence is suspicious; 6 hours means something is wrong. */
export const DEFAULT_THRESHOLDS: StalenessThresholds = {
  stalledAfterMs: 30 * 60 * 1000,
  zombieAfterMs: 6 * 60 * 60 * 1000,
};

export type ProjectActivity = 'active' | 'stalled' | 'zombie' | 'no_activity';

/** Pure classification so the policy is testable without a database. */
export function assessActivity(
  lastActivityIso: string | null,
  now: Date,
  thresholds: StalenessThresholds = DEFAULT_THRESHOLDS,
): ProjectActivity {
  if (!lastActivityIso) return 'no_activity';
  const elapsed = now.getTime() - Date.parse(lastActivityIso);
  if (!Number.isFinite(elapsed) || elapsed < 0) return 'active';
  if (elapsed >= thresholds.zombieAfterMs) return 'zombie';
  if (elapsed >= thresholds.stalledAfterMs) return 'stalled';
  return 'active';
}

export interface WatchdogEntry {
  projectId: string;
  projectState: string;
  lastActivity: string | null;
  activity: ProjectActivity;
}

/** States that mean a project is expected to be making progress. */
const ACTIVE_PROJECT_STATES = ['running', 'connections'];

/**
 * Scans active projects and classifies each by its latest event time.
 * Never throws for one bad project: that project is reported, the scan continues.
 */
export async function runWatchdog(env: Env, now: Date = new Date()): Promise<WatchdogEntry[]> {
  const { results } = await env.DB.prepare(
    `SELECT id, state FROM projects WHERE state IN (${ACTIVE_PROJECT_STATES.map(() => '?').join(',')}) LIMIT 200`,
  )
    .bind(...ACTIVE_PROJECT_STATES)
    .all<{ id: string; state: string }>();

  const entries: WatchdogEntry[] = [];
  for (const row of results ?? []) {
    let lastActivity: string | null = null;
    try {
      const latest = await env.DB.prepare(
        'SELECT MAX(created_at) AS last FROM events WHERE job_id = ?',
      )
        .bind(row.id)
        .first<{ last: string | null }>();
      lastActivity = latest?.last ?? null;
    } catch {
      // A project whose events cannot be read is reported, not fatal.
      lastActivity = null;
    }
    entries.push({
      projectId: row.id,
      projectState: row.state,
      lastActivity,
      activity: assessActivity(lastActivity, now),
    });
  }
  return entries;
}
