/**
 * Conductor orchestrator: governed capability execution.
 *
 * This ties the conductor pieces into one flow that answers the question the
 * brief actually asks ΓÇö "given a capability task, which provider should do it,
 * and what happens when it fails":
 *
 *   1. Vet every candidate provider. A provider that fails the gate (score below
 *      80, or any critical failure) is not allowed to run the task at all.
 *   2. Run the task on the qualified providers through the substitution
 *      controller, which swaps a failing provider for the best remaining one.
 *
 * Vetting is a gate on eligibility, substitution is the runtime response to
 * failure. Keeping them separate but chained here means a provider can never be
 * silently used as a fallback if it did not pass the gate.
 *
 * The executor is injected so this is testable without a live provider.
 */

import { runCapability, type CapabilityAttempt, type CapabilityExecutor } from './capability-executor';
import { scoreVetting, type VettingCheck, type VettingReport } from './vetting';
import type { CapacityLookup, SlotSubstitutionConfig, SubstitutionDecision } from './substitution';

export interface GovernedRunInput {
  slotId: string;
  providerIds: string[];
  config: SlotSubstitutionConfig;
  payload: unknown;
  execute: CapabilityExecutor;
  /** The vetting checks for each candidate provider. */
  vettingChecksFor: (providerId: string) => VettingCheck[];
  maxAttempts?: number;
  capacityOf?: CapacityLookup;
  now?: Date;
}

export interface GovernedVettingEntry {
  provider: string;
  report: VettingReport;
  /** False when the provider failed the gate and was barred from the run. */
  qualified: boolean;
}

export interface GovernedRunResult {
  slotId: string;
  success: boolean;
  providerUsed: string | null;
  attempts: CapabilityAttempt[];
  switches: SubstitutionDecision[];
  vetting: GovernedVettingEntry[];
  /** Providers barred by the vetting gate, in input order. */
  disqualified: string[];
  output: unknown;
}

/**
 * Runs one capability task under conductor governance: vet, then execute with
 * substitution over the providers that passed the gate.
 */
export async function runGovernedCapability(input: GovernedRunInput): Promise<GovernedRunResult> {
  const now = input.now ?? new Date();

  const vetting: GovernedVettingEntry[] = input.providerIds.map((provider) => {
    const report = scoreVetting(provider, input.vettingChecksFor(provider), now);
    return { provider, report, qualified: report.passed };
  });

  const qualified = vetting.filter((entry) => entry.qualified).map((entry) => entry.provider);
  const disqualified = vetting.filter((entry) => !entry.qualified).map((entry) => entry.provider);

  const run = await runCapability({
    slotId: input.slotId,
    providerIds: qualified,
    config: input.config,
    payload: input.payload,
    execute: input.execute,
    maxAttempts: input.maxAttempts,
    capacityOf: input.capacityOf,
    now,
  });

  return { ...run, vetting, disqualified };
}
