/**
 * B6: resume point ΓÇö the "redo at most one task" guarantee.
 *
 * Acceptance test for long runs: "a 24-hour unattended run with a forced
 * restart redoes at most one task." The guarantee comes from stage
 * checkpointing: every completed stage is recorded (completeStage + the
 * /undo checkpoint stack), so after a crash the project resumes at the
 * stage that was in flight ΓÇö the only stage that may be redone ΓÇö and never
 * at a completed one.
 *
 * This module is the pure decision: given what is completed and what was
 * in flight, which stage runs next?
 */

import type { ProjectStage } from '../types';

/** The canonical stage order of the P0..P12 pipeline. */
export const STAGE_ORDER: ProjectStage[] = [
  'P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10', 'P11', 'P12',
];

export interface ResumeDecision {
  /** The stage to run next, or null when everything is complete. */
  next: ProjectStage | null;
  /**
   * The stage being redone after the crash, or null when resumption is clean
   * (the in-flight stage had not started, or was already recorded complete).
   * This is the "at most one task redone" proof: redone is never more than
   * one stage, and never a completed one.
   */
  redone: ProjectStage | null;
  /** Stages that will NOT run again ΓÇö the checkpointed prefix. */
  skipped: ProjectStage[];
}

/**
 * Computes where a restarted project resumes.
 *
 * - A stage recorded in `completedStages` never runs again.
 * - `inFlightStage` (the stage marked running when the process died) is
 *   resumed; because it was never recorded complete, redoing it is the only
 *   permitted repeat.
 * - With no in-flight stage, resumption is the first incomplete stage.
 */
export function computeResumePoint(
  completedStages: string[],
  inFlightStage: ProjectStage | null,
): ResumeDecision {
  const completed = new Set(completedStages);
  const skipped: ProjectStage[] = STAGE_ORDER.filter((stage) => completed.has(stage));

  // The in-flight stage is the one redo we allow ΓÇö but only if it was not
  // somehow also recorded complete (checkpoint races resolve to "done").
  if (inFlightStage && STAGE_ORDER.includes(inFlightStage) && !completed.has(inFlightStage)) {
    return { next: inFlightStage, redone: inFlightStage, skipped };
  }

  const next = STAGE_ORDER.find((stage) => !completed.has(stage)) ?? null;
  return { next, redone: null, skipped };
}

/** True when every stage of the pipeline is recorded complete. */
export function isFullyComplete(completedStages: string[]): boolean {
  return STAGE_ORDER.every((stage) => completedStages.includes(stage));
}
