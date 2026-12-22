/**
 * B4 vetting gate.
 *
 * Before a platform is used as a substitute it is scored out of 100 by a set of
 * checks and must pass at 80 or more (brief 3.9). A critical failure ΓÇö a
 * malicious payload, a broken license, a card wall ΓÇö fails the gate regardless
 * of the numeric score. The score feeds the substitution controller, which
 * refuses any provider below the threshold.
 *
 * Checks are injected, so this is testable without scanning a live platform:
 * tests pass a planted-malicious set and a clean set.
 */

export interface VettingCheck {
  id: string;
  description: string;
  /** A critical failure fails the gate no matter the score. */
  critical: boolean;
  passed: boolean;
  /** Relative importance; defaults to 1 when omitted by the caller. */
  weight: number;
  detail: string;
}

export interface VettingReport {
  platform: string;
  /** 0-100 weighted score across all checks. */
  score: number;
  /** True when the score clears the bar and no critical check failed. */
  passed: boolean;
  checks: VettingCheck[];
  hardFailures: string[];
  scoredAt: string;
}

export const VETTING_PASS_SCORE = 80;

/** Builds a check with sensible defaults. */
export function check(
  id: string,
  description: string,
  passed: boolean,
  options: { critical?: boolean; weight?: number; detail?: string } = {},
): VettingCheck {
  return {
    id,
    description,
    critical: options.critical ?? false,
    passed,
    weight: options.weight ?? 1,
    detail: options.detail ?? (passed ? 'passed' : 'failed'),
  };
}

/** Scores a platform's vetting checks into a 0-100 report. */
export function scoreVetting(platform: string, checks: VettingCheck[], now: Date = new Date()): VettingReport {
  const hardFailures = checks.filter((c) => c.critical && !c.passed).map((c) => c.id);
  const totalWeight = checks.reduce((sum, c) => sum + c.weight, 0);
  const passedWeight = checks.filter((c) => c.passed).reduce((sum, c) => sum + c.weight, 0);
  const score = totalWeight === 0 ? 0 : Math.round((passedWeight / totalWeight) * 100);
  return {
    platform,
    score,
    passed: hardFailures.length === 0 && score >= VETTING_PASS_SCORE,
    checks,
    hardFailures,
    scoredAt: now.toISOString(),
  };
}

/**
 * A standard gate for a candidate platform: clean license, no malicious payload,
 * terms acceptable, and a working test task. The first three are critical.
 */
export function standardVettingChecks(overrides: Partial<Record<string, boolean>> = {}): VettingCheck[] {
  const ok = (id: string) => overrides[id] ?? true;
  return [
    check('license_clean', 'License is permissive and attribution is kept', ok('license_clean'), { critical: true }),
    check('no_malicious_payload', 'No malicious or injected code detected', ok('no_malicious_payload'), { critical: true }),
    check('terms_acceptable', 'Terms of service do not forbid this use', ok('terms_acceptable'), { critical: true }),
    check('test_task_passes', 'A small test task completes successfully', ok('test_task_passes')),
    check('latency_acceptable', 'Response latency is within budget', ok('latency_acceptable')),
  ];
}
