/**
 * Conductor provider-health store.
 *
 * The conductor learns about providers from two sources: canary runs (small
 * scheduled tasks) and vetting gates (score out of 100). This store persists
 * what it learned in KV so the live router can consult it when choosing a
 * provider ΓÇö a provider whose canaries went red, or that failed vetting, stops
 * being chosen even if it still has quota.
 *
 * Platform health is global (not per-account): one account's canary failure is
 * evidence about the platform, not about that account. Quota and keys stay
 * per-account in the ledger and vault; only observed health lives here.
 *
 * Unknown providers are never penalised: a provider with no record is fully
 * eligible, so the store can only remove choices, never invent them.
 */

/** KVNamespace comes from the Workers runtime types (global). */

export interface ConductorHealthRecord {
  /** 0..1 observed health; canaries move it, defaults to 1. */
  health: number;
  /** Latest vetting score 0..100; null means never vetted. */
  vetting_score: number | null;
  /** A banned provider is never chosen, whatever its health. */
  banned: boolean;
  updated_at: string;
}

/** Health below this is red: the provider is not chosen. */
export const HEALTH_RED = 0.3;
/** Health below this is degraded: the provider is chosen last among peers. */
export const HEALTH_DEGRADED = 0.7;
/** Vetting pass bar (brief 3.9). */
export const VETTING_PASS = 80;

/** Canary health movements ΓÇö same constants as the canary runner. */
const CANARY_RECOVERY = 0.15;
const CANARY_DEGRADE = 0.35;

const KEY_PREFIX = 'conductor:health:';

export interface HealthAssessment {
  eligible: boolean;
  /** Why the provider was ruled out, when eligible is false. */
  reason?: 'banned' | 'vetting_failed' | 'health_red';
  /** 0..1 score multiplier penalty applied when the provider is eligible. */
  healthPenalty: number;
  record: ConductorHealthRecord | null;
}

export class ProviderHealthStore {
  private kv: KVNamespace;

  constructor(kv: KVNamespace) {
    this.kv = kv;
  }

  async get(providerId: string): Promise<ConductorHealthRecord | null> {
    return this.kv.get(`${KEY_PREFIX}${providerId}`, 'json');
  }

  async record(providerId: string, patch: Partial<ConductorHealthRecord>): Promise<ConductorHealthRecord> {
    const current = (await this.get(providerId)) ?? {
      health: 1,
      vetting_score: null,
      banned: false,
      updated_at: new Date(0).toISOString(),
    };
    const next: ConductorHealthRecord = {
      ...current,
      ...patch,
      health: clamp01(patch.health ?? current.health),
      updated_at: new Date().toISOString(),
    };
    await this.kv.put(`${KEY_PREFIX}${providerId}`, JSON.stringify(next));
    return next;
  }

  /** Applies one canary outcome: pass nudges health up, fail pushes it down. */
  async recordCanary(providerId: string, passed: boolean): Promise<ConductorHealthRecord> {
    const current = await this.get(providerId);
    const health = current?.health ?? 1;
    const next = passed
      ? Math.min(1, health + CANARY_RECOVERY)
      : Math.max(0, health - CANARY_DEGRADE);
    return this.record(providerId, { health: next });
  }

  /** Applies a vetting report: a failed gate bars the provider. */
  async recordVetting(providerId: string, score: number, passed: boolean): Promise<ConductorHealthRecord> {
    return this.record(providerId, { vetting_score: score, banned: !passed });
  }

  /** The router's question: may this provider be chosen, and at what penalty? */
  async assess(providerId: string): Promise<HealthAssessment> {
    const record = await this.get(providerId);
    if (!record) {
      // Unknown is never penalised ΓÇö the store removes choices, never invents them.
      return { eligible: true, healthPenalty: 0, record: null };
    }
    if (record.vetting_score !== null && record.vetting_score < VETTING_PASS) {
      // Checked before `banned` because a failed gate is the more precise
      // reason (recordVetting also sets banned, but the cause matters).
      return { eligible: false, reason: 'vetting_failed', healthPenalty: 0, record };
    }
    if (record.banned) {
      return { eligible: false, reason: 'banned', healthPenalty: 0, record };
    }
    if (record.health < HEALTH_RED) {
      return { eligible: false, reason: 'health_red', healthPenalty: 0, record };
    }
    if (record.health < HEALTH_DEGRADED) {
      // Degraded but usable: it ranks below healthy peers via the penalty.
      return { eligible: true, healthPenalty: 1 - record.health, record };
    }
    return { eligible: true, healthPenalty: 0, record };
  }
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}
