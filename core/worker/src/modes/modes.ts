/**
 * M9 power-ups: Lite mode and Confidential mode.
 *
 * These are deliberately pure logic so they can be tested without a Worker, a
 * ledger or a provider. The workflow and the router ask this module what to do;
 * this module never performs I/O.
 *
 * Lite mode (brief 7.8): a smaller pipeline for low quota that keeps every
 * safety gate. It starts when the user types /lite or when remaining reasoning
 * and coder capacity falls under 20%. A triad becomes a pair, consultants are
 * skipped, and calls drop by roughly 40%. The P5, P6, P7, P9 and P10 gates are
 * never skipped.
 *
 * Confidential mode (brief 8.5): routes only to local models (Ollama) or pauses
 * and asks. It never sends the spec or code to free hosted tiers. Secrets and
 * personal data are never sent in any mode.
 */

export type ExecutionMode = 'normal' | 'lite' | 'confidential';

/** The five safety gates Lite mode must never skip. */
export const NEVER_SKIPPED_GATES = ['P5', 'P6', 'P7', 'P9', 'P10'] as const;

/** The stage that runs consultants; Lite mode skips it. */
export const CONSULTANTS_STAGE = 'P8';

export interface LiteConstraints {
  lite: true;
  /** A triad becomes a pair: the engineer seat is dropped, reviewer stays. */
  triadRoles: Array<'specialist' | 'reviewer'>;
  /** Consultants (P8) are skipped in Lite mode. */
  skipConsultants: boolean;
  /** Estimated share of calls removed, 0..1. */
  callReduction: number;
  /** Gates that must still run, copied from NEVER_SKIPPED_GATES. */
  neverSkippedGates: string[];
}

export interface ConfidentialPolicy {
  confidential: true;
  /** Providers allowed to see a confidential project. Empty means "none yet". */
  allowedProviders: string[];
  /** When true the job must pause and ask instead of routing anywhere. */
  pauseAndAsk: boolean;
  reason: string;
}

export interface ModeDecision {
  mode: ExecutionMode;
  lite: boolean;
  confidential: boolean;
  reason: string;
  triggeredBy: 'user' | 'capacity' | 'project' | null;
}

/** The capacity fraction under which Lite mode engages (brief 7.8). */
export const LITE_CAPACITY_THRESHOLD = 0.2;

/** Estimated call reduction in Lite mode (brief 7.8 says "about 40%"). */
export const LITE_CALL_REDUCTION = 0.4;

/**
 * Decides the effective mode for a project.
 *
 * Confidential is a privacy guarantee and wins over Lite for routing: a
 * confidential project is confidential whether or not it is also Lite. Lite is
 * reported separately so a project can be both.
 */
export function resolveMode(input: {
  projectConfidential: boolean;
  userRequestedLite: boolean;
  /** Remaining reasoning+coder capacity as a 0..1 fraction. */
  capacityRatio: number;
}): ModeDecision {
  const lite = input.userRequestedLite || input.capacityRatio < LITE_CAPACITY_THRESHOLD;
  const confidential = input.projectConfidential;

  if (confidential && lite) {
    return {
      mode: 'confidential',
      lite: true,
      confidential: true,
      reason: 'project is confidential and Lite conditions are met',
      triggeredBy: input.userRequestedLite ? 'user' : 'capacity',
    };
  }
  if (confidential) {
    return { mode: 'confidential', lite: false, confidential: true, reason: 'project is confidential', triggeredBy: 'project' };
  }
  if (lite) {
    return {
      mode: 'lite',
      lite: true,
      confidential: false,
      reason: input.userRequestedLite ? 'user requested /lite' : 'reasoning+coder capacity below 20%',
      triggeredBy: input.userRequestedLite ? 'user' : 'capacity',
    };
  }
  return { mode: 'normal', lite: false, confidential: false, reason: 'default', triggeredBy: null };
}

/** The pipeline constraints Lite mode imposes. */
export function liteConstraints(): LiteConstraints {
  return {
    lite: true,
    triadRoles: ['specialist', 'reviewer'],
    skipConsultants: true,
    callReduction: LITE_CALL_REDUCTION,
    neverSkippedGates: [...NEVER_SKIPPED_GATES],
  };
}

/**
 * The routing policy for a confidential project.
 *
 * Only providers explicitly marked local (an Ollama endpoint on the user's own
 * machine) may see the work. With no local provider configured the policy is to
 * pause and ask, never to fall through to a hosted tier.
 */
export function confidentialPolicy(localProviders: string[]): ConfidentialPolicy {
  if (localProviders.length > 0) {
    return {
      confidential: true,
      allowedProviders: localProviders,
      pauseAndAsk: false,
      reason: 'confidential: routing to local provider(s) only',
    };
  }
  return {
    confidential: true,
    allowedProviders: [],
    pauseAndAsk: true,
    reason: 'confidential: no local provider configured; pause and ask rather than send to a hosted tier',
  };
}

/**
 * Filters a candidate provider list for a confidential project.
 * Returns the providers that may be used, which is empty when nothing local exists.
 */
export function confidentialAllowedProviders<T extends { id: string; local?: boolean }>(providers: T[]): T[] {
  return providers.filter((provider) => provider.local === true);
}

/**
 * Raised when a Confidential-mode project has no local provider to run on. The
 * workflow turns this into a pause-and-ask card; it is never treated as a
 * transient provider fault, so it must not trigger failover to a hosted tier.
 */
export class ConfidentialPauseError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`Confidential mode: ${reason}`);
    this.name = 'ConfidentialPauseError';
    this.reason = reason;
  }
}
