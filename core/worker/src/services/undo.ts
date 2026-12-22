/**
 * M9: /undo ΓÇö stage checkpoint and rollback.
 *
 * Every stage completion takes a checkpoint of the mutable project state just
 * before the stage is marked done, together with the git tag the runner should
 * create for that stage (brief 12.4). /undo pops the most recent checkpoint
 * and restores the state it captured, so the project returns to the stage
 * before. The restored project is paused: resuming is an explicit action, so
 * an undo never silently re-runs work.
 *
 * These are pure functions over ProjectState so they are testable without a
 * Durable Object; the DO and the route use them.
 */

import type { ProjectState, StageCheckpoint } from '../types';

/** The git tag the runner creates when a stage completes (brief 12.4). */
export function stageGitTag(stage: string): string {
  return `stage-${stage}`;
}

/** Captures the mutable state to restore if `stage` is later undone. */
export function takeCheckpoint(state: ProjectState, stage: string, now: Date = new Date()): StageCheckpoint {
  return {
    stage,
    git_tag: stageGitTag(stage),
    taken_at: now.toISOString(),
    snapshot: {
      stage: state.stage,
      status: state.status,
      current_tasks: structuredClone(state.current_tasks ?? []),
      completed_stages: [...(state.completed_stages ?? [])],
      evidence_bundles: structuredClone(state.evidence_bundles ?? {}),
      contracts: state.contracts ?? null,
      connection_plan: state.connection_plan ?? null,
      plan: state.plan ?? null,
      research: state.research ?? null,
      licenses: state.licenses ?? null,
      triads: structuredClone(state.triads ?? {}),
    },
  };
}

export interface UndoResult {
  /** The stage that was rolled back. */
  undoneStage: string;
  /** The git tag the runner should revert for that stage. */
  gitTag: string;
  /** The restored project state (paused). */
  restored: ProjectState;
}

/**
 * Rolls back the most recently completed stage. Returns null when there is
 * nothing to undo. The input state is never mutated.
 */
export function applyUndo(state: ProjectState): UndoResult | null {
  const checkpoints = state.stage_checkpoints ?? [];
  if (checkpoints.length === 0) return null;

  const checkpoint = checkpoints[checkpoints.length - 1]!;
  const restored: ProjectState = {
    ...state,
    ...structuredClone(checkpoint.snapshot),
    stage_checkpoints: checkpoints.slice(0, -1),
    // An undo pauses the project; resuming is explicit so no work re-runs
    // without the user asking for it.
    status: 'paused',
  };
  return { undoneStage: checkpoint.stage, gitTag: checkpoint.git_tag, restored };
}
