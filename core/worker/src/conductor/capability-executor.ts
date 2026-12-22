/**
 * Conductor capability execution (B2).
 *
 * Runs one capability task and lets the substitution controller decide, per
 * attempt, whether the provider must be swapped. A provider that fails its
 * acceptance check is recorded; once its consecutive-failure threshold is
 * reached the controller ranks the remaining providers and the task continues
 * on the best one. The failed provider is put into cooldown.
 *
 * The executor is injected, so this is testable without a live provider: tests
 * pass a fake that fails or passes per provider.
 */

import {
  SubstitutionController,
  type CapacityLookup,
  type SlotSubstitutionConfig,
  type SubstitutionDecision,
} from './substitution';
import { loadPlatformsConfig } from '../config/platforms';

/**
 * Provider ids that require a payment card. The conductor must never choose one
 * (brief 2.10 and the B2 acceptance criterion), so capability selection excludes
 * them automatically.
 */
export async function needsCardProviderIds(): Promise<Set<string>> {
  const config = await loadPlatformsConfig();
  const blocked = new Set<string>();
  for (const [id, platform] of Object.entries(config.platforms)) {
    if (platform.needs_card) blocked.add(id);
  }
  return blocked;
}

export interface CapabilityRunInput {
  slotId: string;
  providerIds: string[];
  config: SlotSubstitutionConfig;
  payload: unknown;
  execute: CapabilityExecutor;
  /** Upper bound on attempts; defaults to providers x failure threshold. */
  maxAttempts?: number;
  capacityOf?: CapacityLookup;
  now?: Date;
  /** Extra providers to exclude on top of the automatic needs_card block. */
  excludedProviders?: Iterable<string>;
}

/** Executes one capability attempt on a provider. */
export type CapabilityExecutor = (
  providerId: string,
  payload: unknown,
) => Promise<{ passed: boolean; output: unknown; detail: string }>;

export interface CapabilityAttempt {
  providerId: string;
  passed: boolean;
  detail: string;
}

export interface CapabilityRunResult {
  slotId: string;
  success: boolean;
  providerUsed: string | null;
  attempts: CapabilityAttempt[];
  switches: SubstitutionDecision[];
  output: unknown;
}

/**
 * Runs a capability task with automatic substitution. Returns as soon as a
 * provider passes; otherwise it substitutes according to the controller and
 * stops when attempts are exhausted or no eligible provider remains.
 */
export async function runCapability(input: CapabilityRunInput): Promise<CapabilityRunResult> {
  const now = input.now ?? new Date();
  const capacityOf = input.capacityOf ?? (() => 1);

  // Never choose a platform that requires a payment card, plus any caller-side
  // exclusion. This is enforced here so the rule cannot be bypassed by a caller.
  const blocked = await needsCardProviderIds();
  for (const id of input.excludedProviders ?? []) blocked.add(id);
  const eligible = input.providerIds.filter((id) => !blocked.has(id));

  const controller = new SubstitutionController(input.slotId, eligible, input.config, capacityOf);
  const maxAttempts = input.maxAttempts ?? eligible.length * Math.max(1, input.config.failuresBeforeSwitch);

  let current = controller.bestProvider(now);
  const attempts: CapabilityAttempt[] = [];
  const switches: SubstitutionDecision[] = [];

  for (let attempt = 0; attempt < maxAttempts && current !== null; attempt += 1) {
    const result = await input.execute(current, input.payload);
    controller.recordAcceptance(current, result.passed);
    attempts.push({ providerId: current, passed: result.passed, detail: result.detail });

    if (result.passed) {
      return { slotId: input.slotId, success: true, providerUsed: current, attempts, switches, output: result.output };
    }

    const decision = controller.decide(current, now);
    if (decision.shouldSwitch && decision.selectedProvider) {
      switches.push(decision);
      controller.applyCooldown(current, switches.length - 1, now);
      current = decision.selectedProvider;
      // Loop continues on the substituted provider.
    }
    // No switch yet: the loop retries the same provider, accumulating failures
    // toward the threshold.
  }

  return { slotId: input.slotId, success: false, providerUsed: null, attempts, switches, output: null };
}
