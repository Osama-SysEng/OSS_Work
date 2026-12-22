/**
 * B7 discovery loop and bake-offs.
 *
 * The loop, end to end:
 *   1. Scan: candidate platforms for a slot are collected into dossiers and
 *      hard-rejected on the non-negotiables (needs a payment card, dirty
 *      license, critical vetting failure).
 *   2. Bake-off: the challenger and the incumbent run the same suite of tasks.
 *      A blind judge scores the outputs ΓÇö it sees labels A and B, never
 *      platform identities, and the challenger's label alternates per run so
 *      position cannot bias the result.
 *   3. Promotion rule: two consecutive bake-off wins propose the challenger.
 *      Any loss drops the candidate.
 *   4. Freeze: after a promotion proposal the slot freezes for 7 days ΓÇö no
 *      further bake-offs are accepted during the freeze, so a fresh error
 *      cannot churn an adopted change.
 *   5. Weekly report: deterministic summary of the loop's state.
 *
 * Executors and the judge are injected, so the whole loop is testable with
 * fakes ΓÇö including the planted-better and planted-worse acceptance cases.
 */

export interface CandidateDossier {
  id: string;
  slot: string;
  /** Where the candidate was discovered (registry, scout, manual, ...). */
  source: string;
  needsCard: boolean;
  excluded?: boolean;
  licensePermissive: boolean;
  /** True when vetting recorded a critical failure (e.g. malicious payload). */
  criticalFailure: boolean;
  /** Latest vetting score 0..100, or null when never vetted. */
  vettingScore: number | null;
  summary: string;
}

export type RejectReason =
  | 'needs_card'
  | 'excluded'
  | 'license'
  | 'critical_failure'
  | 'vetting_failed'
  | 'wrong_slot'
  | 'already_incumbent';

export interface ScanResult {
  eligible: CandidateDossier[];
  rejected: Array<{ candidate: CandidateDossier; reasons: RejectReason[] }>;
}

/** The vetting pass bar (mirrors the B4 gate). */
export const DISCOVERY_VETTING_PASS = 80;
/** Consecutive bake-off wins required to propose a promotion. */
export const WINS_TO_PROPOSE = 2;
/** Days the slot freezes after a promotion proposal. */
export const FREEZE_DAYS = 7;

/**
 * Scans dossiers for one slot. Hard rules reject before any bake-off is run:
 * a candidate that needs a card, has a dirty license, failed vetting
 * critically, or is already the incumbent never reaches the suite.
 */
export function scanCandidates(
  dossiers: CandidateDossier[],
  slot: string,
  incumbentId: string,
): ScanResult {
  const eligible: CandidateDossier[] = [];
  const rejected: ScanResult['rejected'] = [];

  for (const candidate of dossiers) {
    const reasons: RejectReason[] = [];
    if (candidate.slot !== slot) reasons.push('wrong_slot');
    if (candidate.id === incumbentId) reasons.push('already_incumbent');
    if (candidate.needsCard) reasons.push('needs_card');
    if (candidate.excluded) reasons.push('excluded');
    if (!candidate.licensePermissive) reasons.push('license');
    if (candidate.criticalFailure) reasons.push('critical_failure');
    if (candidate.vettingScore !== null && candidate.vettingScore < DISCOVERY_VETTING_PASS) {
      reasons.push('vetting_failed');
    }
    if (reasons.length === 0) eligible.push(candidate);
    else rejected.push({ candidate, reasons });
  }
  return { eligible, rejected };
}

// ---------------------------------------------------------------------------
// Bake-offs
// ---------------------------------------------------------------------------

export interface BakeOffTask {
  id: string;
  payload: unknown;
}

export interface BakeOffOutcome {
  output: unknown;
  passed: boolean;
  latencyMs?: number;
}

export type BakeOffExecutor = (platformId: string, task: BakeOffTask) => Promise<BakeOffOutcome>;

/**
 * The blind judge. It receives only labelled outputs ΓÇö no platform ids, no
 * model names ΓÇö and answers which label produced the better output.
 */
export interface BlindJudgeInput {
  task: BakeOffTask;
  a: unknown;
  b: unknown;
}
export type BlindJudge = (input: BlindJudgeInput) => 'A' | 'B' | 'tie' | Promise<'A' | 'B' | 'tie'>;

export interface BakeOffTaskResult {
  taskId: string;
  challengerPassed: boolean;
  incumbentPassed: boolean;
  /** The judge's pick in platform terms, revealed after judging. */
  judgeWinner: 'challenger' | 'incumbent' | 'tie';
  challengerScore: number;
  incumbentScore: number;
  winner: 'challenger' | 'incumbent' | 'tie';
}

export interface BakeOffResult {
  slot: string;
  incumbentId: string;
  challengerId: string;
  runIndex: number;
  /** Labels the judge saw (revealed here, after the fact). */
  challengerLabel: 'A' | 'B';
  tasks: BakeOffTaskResult[];
  challengerScore: number;
  incumbentScore: number;
  /** True only on a strict task-win majority for the challenger. */
  challengerWon: boolean;
  draw: boolean;
}

/** Per-task scoring: functional pass is worth 2, a judge win 1, faster 0.25. */
function scoreTask(
  challenger: BakeOffOutcome,
  incumbent: BakeOffOutcome,
  judgePick: 'challenger' | 'incumbent' | 'tie',
): { challengerScore: number; incumbentScore: number; winner: BakeOffTaskResult['winner'] } {
  let challengerScore = 0;
  let incumbentScore = 0;
  if (challenger.passed) challengerScore += 2;
  if (incumbent.passed) incumbentScore += 2;
  if (judgePick === 'challenger') challengerScore += 1;
  else if (judgePick === 'incumbent') incumbentScore += 1;
  else {
    challengerScore += 0.5;
    incumbentScore += 0.5;
  }
  if (challenger.latencyMs !== undefined && incumbent.latencyMs !== undefined) {
    if (challenger.latencyMs < incumbent.latencyMs) challengerScore += 0.25;
    else if (incumbent.latencyMs < challenger.latencyMs) incumbentScore += 0.25;
  }
  const winner =
    challengerScore > incumbentScore ? 'challenger' : incumbentScore > challengerScore ? 'incumbent' : 'tie';
  return { challengerScore, incumbentScore, winner };
}

/**
 * Runs one bake-off. Labels alternate with runIndex (even: challenger is B,
 * odd: challenger is A) so a judge with a positional bias cannot systematically
 * favour either platform.
 */
export async function runBakeOff(input: {
  slot: string;
  incumbentId: string;
  challengerId: string;
  tasks: BakeOffTask[];
  execute: BakeOffExecutor;
  judge: BlindJudge;
  runIndex: number;
}): Promise<BakeOffResult> {
  const challengerLabel: 'A' | 'B' = input.runIndex % 2 === 0 ? 'B' : 'A';
  const incumbentLabel: 'A' | 'B' = challengerLabel === 'A' ? 'B' : 'A';

  const taskResults: BakeOffTaskResult[] = [];
  let challengerWins = 0;
  let incumbentWins = 0;
  let challengerScore = 0;
  let incumbentScore = 0;

  for (const task of input.tasks) {
    const [challengerOutcome, incumbentOutcome] = await Promise.all([
      input.execute(input.challengerId, task),
      input.execute(input.incumbentId, task),
    ]);

    const labelled: Record<'A' | 'B', BakeOffOutcome> = {
      [challengerLabel]: challengerOutcome,
      [incumbentLabel]: incumbentOutcome,
    } as Record<'A' | 'B', BakeOffOutcome>;
    const pick = await input.judge({ task, a: labelled.A.output, b: labelled.B.output });
    const judgeWinner: BakeOffTaskResult['judgeWinner'] =
      pick === 'tie' ? 'tie' : pick === challengerLabel ? 'challenger' : 'incumbent';

    const scored = scoreTask(challengerOutcome, incumbentOutcome, judgeWinner);
    challengerScore += scored.challengerScore;
    incumbentScore += scored.incumbentScore;
    if (scored.winner === 'challenger') challengerWins += 1;
    else if (scored.winner === 'incumbent') incumbentWins += 1;

    taskResults.push({
      taskId: task.id,
      challengerPassed: challengerOutcome.passed,
      incumbentPassed: incumbentOutcome.passed,
      judgeWinner,
      challengerScore: scored.challengerScore,
      incumbentScore: scored.incumbentScore,
      winner: scored.winner,
    });
  }

  return {
    slot: input.slot,
    incumbentId: input.incumbentId,
    challengerId: input.challengerId,
    runIndex: input.runIndex,
    challengerLabel,
    tasks: taskResults,
    challengerScore,
    incumbentScore,
    challengerWon: challengerWins > incumbentWins,
    draw: challengerWins === incumbentWins,
  };
}

// ---------------------------------------------------------------------------
// Promotion tracking and the freeze
// ---------------------------------------------------------------------------

export type CandidateStatus = 'tracking' | 'proposed' | 'dropped';

export interface CandidateState {
  slot: string;
  candidateId: string;
  incumbentId: string;
  status: CandidateStatus;
  consecutiveWins: number;
  bakeOffs: number;
  proposedAt: string | null;
  droppedAt: string | null;
  /** ISO timestamp until which the slot is frozen (after a proposal). */
  freezeUntil: string | null;
}

export type PromotionTransition = 'proposed' | 'dropped' | 'tracking' | 'frozen' | 'already_dropped';

export interface PromotionDecision {
  accepted: boolean;
  transition: PromotionTransition;
  state: CandidateState;
}

/** Tracks candidates across bake-offs and enforces the promotion rules. */
export class PromotionTracker {
  private states = new Map<string, CandidateState>();

  constructor(states: CandidateState[] = []) {
    for (const state of states) this.states.set(this.key(state.slot, state.candidateId), { ...state });
  }

  private key(slot: string, candidateId: string): string {
    return `${slot}:${candidateId}`;
  }

  get(slot: string, candidateId: string): CandidateState | undefined {
    return this.states.get(this.key(slot, candidateId));
  }

  all(): CandidateState[] {
    return [...this.states.values()];
  }

  /** Adds a discovered candidate without resetting any persisted progress. */
  track(slot: string, candidateId: string, incumbentId: string): CandidateState {
    const key = this.key(slot, candidateId);
    const existing = this.states.get(key);
    if (existing) return existing;
    const state: CandidateState = {
      slot,
      candidateId,
      incumbentId,
      status: 'tracking',
      consecutiveWins: 0,
      bakeOffs: 0,
      proposedAt: null,
      droppedAt: null,
      freezeUntil: null,
    };
    this.states.set(key, state);
    return state;
  }

  /** True while the slot's freeze from a promotion proposal is still active. */
  isFrozen(state: CandidateState, now: Date): boolean {
    return state.freezeUntil !== null && Date.parse(state.freezeUntil) > now.getTime();
  }

  /**
   * Records one bake-off outcome.
   *
   * - Two consecutive wins propose the promotion and freeze the slot 7 days.
   * - Any non-win (loss or draw) drops the candidate: the planted-worse case.
   * - During the freeze, outcomes are refused without mutating state.
   */
  record(result: BakeOffResult, now: Date = new Date()): PromotionDecision {
    const key = this.key(result.slot, result.challengerId);
    let state = this.states.get(key);
    if (!state) {
      state = {
        slot: result.slot,
        candidateId: result.challengerId,
        incumbentId: result.incumbentId,
        status: 'tracking',
        consecutiveWins: 0,
        bakeOffs: 0,
        proposedAt: null,
        droppedAt: null,
        freezeUntil: null,
      };
    }

    if (state.status === 'dropped') {
      return { accepted: false, transition: 'already_dropped', state };
    }
    const slotFreeze = this.all()
      .filter((candidate) => candidate.slot === result.slot)
      .map((candidate) => candidate.freezeUntil)
      .filter((until): until is string => until !== null)
      .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
    if (slotFreeze && Date.parse(slotFreeze) > now.getTime()) {
      return { accepted: false, transition: 'frozen', state };
    }

    this.states.set(key, state);
    state.bakeOffs += 1;

    if (!result.challengerWon) {
      state.status = 'dropped';
      state.consecutiveWins = 0;
      state.droppedAt = now.toISOString();
      return { accepted: true, transition: 'dropped', state };
    }

    state.consecutiveWins += 1;
    if (state.consecutiveWins >= WINS_TO_PROPOSE) {
      state.status = 'proposed';
      state.proposedAt = now.toISOString();
      state.freezeUntil = new Date(now.getTime() + FREEZE_DAYS * 24 * 60 * 60 * 1000).toISOString();
      return { accepted: true, transition: 'proposed', state };
    }
    return { accepted: true, transition: 'tracking', state };
  }
}

// ---------------------------------------------------------------------------
// Weekly report
// ---------------------------------------------------------------------------

export interface WeeklyReport {
  generatedAt: string;
  tracking: number;
  proposed: number;
  dropped: number;
  frozen: number;
  /** Deterministic human-readable lines, one per candidate, sorted. */
  lines: string[];
}

/** Builds the deterministic weekly summary of the discovery loop. */
export function buildWeeklyReport(tracker: PromotionTracker, now: Date = new Date()): WeeklyReport {
  const states = tracker
    .all()
    .slice()
    .sort((a, b) => (a.slot === b.slot ? a.candidateId.localeCompare(b.candidateId) : a.slot.localeCompare(b.slot)));

  let tracking = 0;
  let proposed = 0;
  let dropped = 0;
  let frozen = 0;
  const lines: string[] = [];

  for (const state of states) {
    const isFrozen = tracker.isFrozen(state, now);
    if (state.status === 'tracking') tracking += 1;
    else if (state.status === 'proposed') proposed += 1;
    else dropped += 1;
    if (isFrozen) frozen += 1;

    const base = `[${state.slot}] ${state.candidateId} vs ${state.incumbentId}: ${state.status}, bake-offs=${state.bakeOffs}, consecutiveWins=${state.consecutiveWins}`;
    if (state.status === 'proposed') {
      const daysLeft = isFrozen
        ? Math.ceil((Date.parse(state.freezeUntil!) - now.getTime()) / (24 * 60 * 60 * 1000))
        : 0;
      lines.push(`${base}; promotion proposed at ${state.proposedAt}; slot frozen for ${daysLeft} more day(s)`);
    } else if (state.status === 'dropped') {
      lines.push(`${base}; dropped at ${state.droppedAt}`);
    } else {
      lines.push(base);
    }
  }

  return { generatedAt: now.toISOString(), tracking, proposed, dropped, frozen, lines };
}
