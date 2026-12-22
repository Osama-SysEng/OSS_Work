/**
 * B2 capability-slot substitution controller (brief 3.7).
 *
 * A capability slot is a specialty (code generation, image generation, and so
 * on) with an ordered list of providers. When a provider fails enough, the
 * controller pauses the task, ranks the remaining providers by
 * health x quality x free capacity, and continues on the best one. The failed
 * provider is re-tested after a cooldown and restored when healthy.
 *
 * The core decisions are pure functions so they can be tested without a Worker,
 * a ledger or a live provider. State tracking lives in SubstitutionController.
 */

export interface SlotSubstitutionConfig {
  /** Consecutive failed acceptance checks before switching (brief: 3). */
  failuresBeforeSwitch: number;
  /** Cooldown ladder in minutes for re-testing a failed provider. */
  cooldownMinutes: number[];
  /** Vetting score below which a provider is not used (brief: 80). */
  minVettingScore: number;
}

export interface ProviderHealthState {
  providerId: string;
  consecutiveAcceptanceFailures: number;
  consecutiveErrorsOrTimeouts: number;
  /** Rolling acceptance results, oldest first, most recent last. */
  acceptanceHistory: boolean[];
  /** 0..1 rolling health; red when the canary marks it down. */
  health: number;
  /** 0..100 vetting score. */
  vettingScore: number;
  /** ISO time until which this provider is in cooldown, or null. */
  cooldownUntil: string | null;
  quotaExhausted: boolean;
  banned: boolean;
}

export type SubstitutionTrigger =
  | 'acceptance_failures'
  | 'errors_or_timeouts'
  | 'quota_exhausted'
  | 'banned_or_wall'
  | 'health_red'
  | 'vetting_below_threshold';

export interface RankedProvider {
  providerId: string;
  score: number;
  health: number;
  quality: number;
  capacity: number;
}

export interface SubstitutionDecision {
  shouldSwitch: boolean;
  trigger: SubstitutionTrigger | null;
  failedProvider: string;
  selectedProvider: string | null;
  ranked: RankedProvider[];
  reason: string;
}

/** A provider's free capacity as a 0..1 fraction, from the quota ledger. */
export type CapacityLookup = (providerId: string) => number;

const MAX_HISTORY = 20;
const ERRORS_BEFORE_SWITCH = 5;
const HEALTH_RED_THRESHOLD = 0.3;

/**
 * Quality is the rolling mean of the last 20 acceptance results, weighted
 * toward recent ones (brief 3.7). A result of true counts 1, false counts 0.
 */
export function qualityFromHistory(history: boolean[]): number {
  const recent = history.slice(-MAX_HISTORY);
  if (recent.length === 0) return 0;
  let weighted = 0;
  let totalWeight = 0;
  recent.forEach((passed, index) => {
    const weight = index + 1; // newest carries the most weight
    weighted += (passed ? 1 : 0) * weight;
    totalWeight += weight;
  });
  return totalWeight === 0 ? 0 : weighted / totalWeight;
}

/** Records one acceptance outcome, keeping the rolling window bounded. */
export function recordAcceptance(history: boolean[], passed: boolean): boolean[] {
  const next = [...history, passed];
  return next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
}

/**
 * Decides whether a provider must be substituted, and why. Returns null when
 * the provider is still within its limits.
 */
export function detectTrigger(
  state: ProviderHealthState,
  config: SlotSubstitutionConfig,
  now: Date = new Date(),
): SubstitutionTrigger | null {
  if (state.banned) return 'banned_or_wall';
  if (state.quotaExhausted) return 'quota_exhausted';
  if (state.consecutiveAcceptanceFailures >= config.failuresBeforeSwitch) {
    return 'acceptance_failures';
  }
  if (state.consecutiveErrorsOrTimeouts >= ERRORS_BEFORE_SWITCH) {
    return 'errors_or_timeouts';
  }
  if (state.health < HEALTH_RED_THRESHOLD) return 'health_red';
  if (state.vettingScore < config.minVettingScore) return 'vetting_below_threshold';
  if (state.cooldownUntil && new Date(state.cooldownUntil) > now) return null;
  return null;
}

/** True when a provider is currently unusable for substitution. */
export function isProviderUnavailable(
  state: ProviderHealthState,
  minVettingScore: number,
  now: Date = new Date(),
): boolean {
  if (state.banned || state.quotaExhausted) return true;
  if (state.vettingScore < minVettingScore) return true;
  if (state.cooldownUntil && new Date(state.cooldownUntil) > now) return true;
  return false;
}

/**
 * Ranks the eligible providers for a slot by health x quality x free capacity.
 * Providers that are banned, exhausted, under-vetted or in cooldown are excluded.
 */
export function rankProviders(
  providerIds: string[],
  states: Record<string, ProviderHealthState>,
  capacityOf: CapacityLookup,
  minVettingScore: number,
  now: Date = new Date(),
): RankedProvider[] {
  const ranked: RankedProvider[] = [];
  for (const providerId of providerIds) {
    const state = states[providerId];
    if (!state) continue;
    if (isProviderUnavailable(state, minVettingScore, now)) continue;
    const health = Math.max(0, Math.min(1, state.health));
    const quality = qualityFromHistory(state.acceptanceHistory);
    const capacity = Math.max(0, Math.min(1, capacityOf(providerId)));
    ranked.push({
      providerId,
      health,
      quality,
      capacity,
      score: health * quality * capacity,
    });
  }
  return ranked.sort((a, b) => b.score - a.score || a.providerId.localeCompare(b.providerId));
}

/**
 * The full substitution decision: should we switch, why, and to whom.
 * The failed provider is excluded from ranking; the best eligible one is chosen.
 */
export function decideSubstitution(input: {
  failedProvider: string;
  providerIds: string[];
  states: Record<string, ProviderHealthState>;
  config: SlotSubstitutionConfig;
  capacityOf: CapacityLookup;
  now?: Date;
}): SubstitutionDecision {
  const now = input.now ?? new Date();
  const failedState = input.states[input.failedProvider];
  const trigger = failedState ? detectTrigger(failedState, input.config, now) : 'acceptance_failures';

  const ranked = rankProviders(
    input.providerIds.filter((id) => id !== input.failedProvider),
    input.states,
    input.capacityOf,
    input.config.minVettingScore,
    now,
  );

  const selected = ranked[0]?.providerId ?? null;
  return {
    shouldSwitch: trigger !== null && selected !== null,
    trigger,
    failedProvider: input.failedProvider,
    selectedProvider: selected,
    ranked,
    reason:
      trigger === null
        ? 'provider is within its limits; no substitution'
        : selected === null
          ? `trigger "${trigger}" but no eligible provider remains`
          : `switching from ${input.failedProvider} to ${selected} (trigger: ${trigger})`,
  };
}

/** The cooldown duration to apply after a substitution, doubling up the ladder. */
export function cooldownForAttempt(config: SlotSubstitutionConfig, attempt: number): number {
  const minutes = config.cooldownMinutes[Math.min(attempt, config.cooldownMinutes.length - 1)];
  return (minutes ?? config.cooldownMinutes[config.cooldownMinutes.length - 1] ?? 60) * 60000;
}

/**
 * Stateful tracker for one slot. Keeps per-provider health and decides whether
 * the current provider must be substituted.
 */
export class SubstitutionController {
  private states: Record<string, ProviderHealthState> = {};

  constructor(
    private readonly slotId: string,
    private readonly providerIds: string[],
    private readonly config: SlotSubstitutionConfig,
    private readonly capacityOf: CapacityLookup = () => 1,
  ) {
    for (const id of providerIds) {
      this.states[id] = {
        providerId: id,
        consecutiveAcceptanceFailures: 0,
        consecutiveErrorsOrTimeouts: 0,
        acceptanceHistory: [],
        health: 1,
        vettingScore: 100,
        cooldownUntil: null,
        quotaExhausted: false,
        banned: false,
      };
    }
  }

  getState(providerId: string): ProviderHealthState | undefined {
    return this.states[providerId];
  }

  /** Records an acceptance result for a provider. */
  recordAcceptance(providerId: string, passed: boolean): void {
    const state = this.states[providerId];
    if (!state) return;
    state.acceptanceHistory = recordAcceptance(state.acceptanceHistory, passed);
    if (passed) {
      state.consecutiveAcceptanceFailures = 0;
      state.consecutiveErrorsOrTimeouts = 0;
    } else {
      state.consecutiveAcceptanceFailures += 1;
    }
  }

  /** Records an error or timeout for a provider. */
  recordError(providerId: string): void {
    const state = this.states[providerId];
    if (!state) return;
    state.consecutiveErrorsOrTimeouts += 1;
    state.health = Math.max(0, state.health - 0.1);
  }

  /** Marks a provider's quota exhausted or ban. */
  markUnavailable(providerId: string, kind: 'quota' | 'banned'): void {
    const state = this.states[providerId];
    if (!state) return;
    if (kind === 'quota') state.quotaExhausted = true;
    if (kind === 'banned') state.banned = true;
  }

  /** Decides whether the given provider must be substituted, and to whom. */
  decide(failedProvider: string, now: Date = new Date()): SubstitutionDecision {
    return decideSubstitution({
      failedProvider,
      providerIds: this.providerIds,
      states: this.states,
      config: this.config,
      capacityOf: this.capacityOf,
      now,
    });
  }

  /** The current best eligible provider, or null when none is eligible. */
  bestProvider(now: Date = new Date()): string | null {
    const ranked = rankProviders(this.providerIds, this.states, this.capacityOf, this.config.minVettingScore, now);
    return ranked[0]?.providerId ?? null;
  }

  /** Puts a provider into cooldown after a substitution away from it. */
  applyCooldown(providerId: string, attempt: number, now: Date = new Date()): void {
    const state = this.states[providerId];
    if (!state) return;
    state.cooldownUntil = new Date(now.getTime() + cooldownForAttempt(this.config, attempt)).toISOString();
  }

  /** Clears cooldown and restores a provider that has recovered. */
  restore(providerId: string): void {
    const state = this.states[providerId];
    if (!state) return;
    state.cooldownUntil = null;
    state.quotaExhausted = false;
    state.consecutiveAcceptanceFailures = 0;
    state.consecutiveErrorsOrTimeouts = 0;
  }
}
