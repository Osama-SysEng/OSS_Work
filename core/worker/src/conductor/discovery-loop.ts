/** Scheduled B7 registry scan, durable promotion tracking, and weekly report. */
import type { Env } from '../env';
import { loadPlatformsConfig } from '../config/platforms';
import { ProviderHealthStore } from './health-store';
import {
  PromotionTracker,
  buildWeeklyReport,
  scanCandidates,
  type CandidateDossier,
  type CandidateState,
  type BakeOffResult,
} from './discovery';

const STATE_KEY = 'conductor:discovery:state:v1';
const SCAN_KEY = 'conductor:discovery:last-scan:v1';
const WEEKLY_KEY = 'conductor:discovery:weekly-report:v1';

interface DiscoveryStateRecord {
  version: 1;
  updatedAt: string;
  candidates: CandidateState[];
}

export interface DiscoveryScanSummary {
  scannedAt: string;
  slots: number;
  candidates: number;
  eligible: number;
  rejected: number;
  rejectionReasons: Record<string, number>;
  tracked: number;
  source: 'platform_registry';
  /** Detailed public registry evidence; never includes provider outputs or credentials. */
  dossiers: Array<{ candidate: CandidateDossier; incumbentId: string; reasons: string[] }>;
}

function slotFor(category: string, capability?: string | string[]): string[] {
  if (capability) return (Array.isArray(capability) ? capability : [capability]).map((value) => `capability:${value}`);
  return [`category:${category}`];
}

function validStates(value: unknown): CandidateState[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is CandidateState => {
    if (!item || typeof item !== 'object') return false;
    const state = item as Partial<CandidateState>;
    return typeof state.slot === 'string'
      && typeof state.candidateId === 'string'
      && typeof state.incumbentId === 'string'
      && (state.status === 'tracking' || state.status === 'proposed' || state.status === 'dropped')
      && Number.isInteger(state.consecutiveWins)
      && Number.isInteger(state.bakeOffs)
      && (state.freezeUntil === null || typeof state.freezeUntil === 'string');
  });
}

async function loadTracker(env: Env): Promise<PromotionTracker> {
  const saved = await env.CACHE_KV.get(STATE_KEY, 'json') as DiscoveryStateRecord | null;
  return new PromotionTracker(validStates(saved?.candidates));
}

async function saveTracker(env: Env, tracker: PromotionTracker, now: Date): Promise<void> {
  const record: DiscoveryStateRecord = {
    version: 1,
    updatedAt: now.toISOString(),
    candidates: tracker.all(),
  };
  await env.CACHE_KV.put(STATE_KEY, JSON.stringify(record));
}

/** Called by the bake-off executor after a completed comparison; stores only scores/state, never outputs or keys.
 * KV is eventually consistent: this single-writer maintenance path must not be used for concurrent runner callbacks.
 */
export async function recordDiscoveryBakeOff(env: Env, result: BakeOffResult, now: Date = new Date()) {
  const tracker = await loadTracker(env);
  const decision = tracker.record(result, now);
  if (decision.accepted) await saveTracker(env, tracker, now);
  return decision;
}

/**
 * Reads the real embedded platform registry and current conductor vetting
 * records. A registry entry can pass the license gate only when its config has
 * explicit `license_permissive: true`; missing evidence is rejected.
 * This scan discovers and tracks candidates, but does not claim to run a
 * bake-off: execution still requires the configured candidate runner/judge.
 */
export async function runDiscoveryScan(env: Env, now: Date = new Date()): Promise<DiscoveryScanSummary> {
  const [config, tracker] = await Promise.all([loadPlatformsConfig(), loadTracker(env)]);
  const health = new ProviderHealthStore(env.CACHE_KV);
  const registry = Object.entries(config.platforms);
  const groups = new Map<string, Array<{ id: string; config: (typeof config.platforms)[string] }>>();

  for (const [id, platform] of registry) {
    for (const slot of slotFor(platform.category, platform.capability)) {
      const group = groups.get(slot) ?? [];
      group.push({ id, config: platform });
      groups.set(slot, group);
    }
  }

  let candidateCount = 0;
  let eligibleCount = 0;
  let rejectedCount = 0;
  let trackedCount = 0;
  const rejectionReasons: Record<string, number> = {};
  const dossiers: DiscoveryScanSummary['dossiers'] = [];
  let slotCount = 0;

  for (const [slot, entries] of groups) {
    if (entries.length < 2) continue;
    // Registry order is the existing selection order; keep it as the baseline
    // until there is measured evidence to change it.
    const incumbent = entries.find(({ config: item }) => item.status !== 'excluded' && !item.needs_card) ?? entries[0];
    if (!incumbent) continue;
    const slotDossiers: CandidateDossier[] = await Promise.all(entries.map(async ({ id, config: item }) => {
      const evidence = await health.get(id);
      return {
        id,
        slot,
        source: 'platform_registry',
        needsCard: item.needs_card,
        excluded: item.status === 'excluded',
        licensePermissive: item.license_permissive === true,
        criticalFailure: evidence?.banned ?? false,
        vettingScore: evidence?.vetting_score ?? null,
        summary: item.notes ?? `${item.category} registry entry; automation=${item.automation_allowed}`,
      };
    }));
    const candidates = slotDossiers.filter((candidate) => candidate.id !== incumbent.id);
    if (!candidates.length) continue;
    slotCount += 1;
    candidateCount += candidates.length;
    const scan = scanCandidates(candidates, slot, incumbent.id);
    dossiers.push(...scan.eligible.map((candidate) => ({ candidate, incumbentId: incumbent.id, reasons: [] })));
    dossiers.push(...scan.rejected.map((row) => ({ ...row, incumbentId: incumbent.id })));
    eligibleCount += scan.eligible.length;
    rejectedCount += scan.rejected.length;
    for (const row of scan.rejected) {
      for (const reason of row.reasons) rejectionReasons[reason] = (rejectionReasons[reason] ?? 0) + 1;
    }
    for (const candidate of scan.eligible) {
      tracker.track(slot, candidate.id, incumbent.id);
      trackedCount += 1;
    }
  }

  await saveTracker(env, tracker, now);
  const summary: DiscoveryScanSummary = {
    scannedAt: now.toISOString(),
    slots: slotCount,
    candidates: candidateCount,
    eligible: eligibleCount,
    rejected: rejectedCount,
    rejectionReasons,
    tracked: trackedCount,
    source: 'platform_registry',
    dossiers,
  };
  await env.CACHE_KV.put(SCAN_KEY, JSON.stringify(summary));
  return summary;
}

/** Persists and returns a weekly report from durable promotion state. */
export async function runWeeklyDiscoveryReport(env: Env, now: Date = new Date()) {
  const tracker = await loadTracker(env);
  const report = {
    ...buildWeeklyReport(tracker, now),
    latestScan: await env.CACHE_KV.get(SCAN_KEY, 'json') as DiscoveryScanSummary | null,
    bakeOffsExecuted: tracker.all().reduce((sum, state) => sum + state.bakeOffs, 0),
  };
  await env.CACHE_KV.put(WEEKLY_KEY, JSON.stringify(report));
  return report;
}

/** Read-only helper for authenticated admin/report routes and tests. */
export async function getDiscoveryState(env: Env) {
  const [state, scan, weeklyReport] = await Promise.all([
    env.CACHE_KV.get(STATE_KEY, 'json'),
    env.CACHE_KV.get(SCAN_KEY, 'json'),
    env.CACHE_KV.get(WEEKLY_KEY, 'json'),
  ]);
  return { state, scan, weeklyReport };
}
