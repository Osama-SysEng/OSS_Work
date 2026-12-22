/**
 * B3 canary runner.
 *
 * A canary is a tiny task run against one platform for one capability slot on a
 * schedule (the brief: nightly, one tiny task per platform and capability). The
 * result updates that provider's health, which the substitution controller reads
 * ΓÇö a provider whose canaries go red becomes eligible for substitution even if
 * it has not failed a real task yet.
 *
 * The task runner is injected so this is testable without a live platform: tests
 * pass a fake that passes or fails per platform.
 */

import type { ProviderHealthState } from './substitution';

export interface CanaryTask {
  platform: string;
  slot: string;
  /** The tiny task payload handed to the runner. */
  task: unknown;
}

export interface CanaryOutcome {
  passed: boolean;
  detail: string;
}

export type CanaryRunner = (task: CanaryTask) => Promise<CanaryOutcome>;

export interface CanaryResult extends CanaryOutcome {
  platform: string;
  slot: string;
  ranAt: string;
}

/** Health movement per canary outcome. */
const CANARY_RECOVERY = 0.15;
const CANARY_DEGRADE = 0.35;

/** Runs every canary task and collects the results. */
export async function runCanaries(tasks: CanaryTask[], runner: CanaryRunner, now: Date = new Date()): Promise<CanaryResult[]> {
  const results: CanaryResult[] = [];
  for (const task of tasks) {
    const outcome = await runner(task);
    results.push({
      platform: task.platform,
      slot: task.slot,
      passed: outcome.passed,
      detail: outcome.detail,
      ranAt: now.toISOString(),
    });
  }
  return results;
}

/**
 * Applies one canary result to a provider's health. A pass nudges health back
 * toward 1; a failure degrades it. Repeated failures push health below the red
 * threshold, which the substitution controller treats as a trigger.
 */
export function applyCanaryResult(state: ProviderHealthState, result: CanaryResult): void {
  if (result.passed) {
    state.health = Math.min(1, state.health + CANARY_RECOVERY);
    return;
  }
  state.health = Math.max(0, state.health - CANARY_DEGRADE);
}

/**
 * Groups canary results by platform and returns the net health movement, so a
 * conductor can apply a platform's canaries in one step.
 */
export function summariseCanaries(results: CanaryResult[]): Array<{ platform: string; passed: number; failed: number }> {
  const byPlatform = new Map<string, { passed: number; failed: number }>();
  for (const result of results) {
    const entry = byPlatform.get(result.platform) ?? { passed: 0, failed: 0 };
    if (result.passed) entry.passed += 1;
    else entry.failed += 1;
    byPlatform.set(result.platform, entry);
  }
  return [...byPlatform.entries()].map(([platform, counts]) => ({ platform, ...counts }));
}
