import type { Env } from '../env';
import type {
  Envelope,
  EvidenceBundle,
  MergeReadyReport,
  PlanTask,
  ProjectPlan,
  TeamGraph,
  TriadRoster,
  TriadRun,
  TriadState,
} from '../types';
import { buildTeamGraphs } from '../orchestration/team-graph';
import {
  applyTriadEvent,
  buildTriadRoster,
  createTriadRun,
  evaluateMergeReady,
} from '../orchestration/triad';
import { sendWorkflowEvent } from './projects';

const BUILD_TASK = /^T-1\d0$/;

/** The build task a team owns, or null when the plan skipped that team. */
export function findTeamTask(plan: ProjectPlan, team: string): PlanTask | null {
  const normalized = team === 'api' ? 'backend' : team;
  return (
    plan.tasks.find((task) => BUILD_TASK.test(task.id) && task.team === normalized) ??
    plan.tasks.find((task) => BUILD_TASK.test(task.id) && task.team === team) ??
    null
  );
}

export function teamGraphFor(plan: ProjectPlan, team: string): TeamGraph | null {
  const normalized = team === 'api' ? 'backend' : team;
  return buildTeamGraphs(plan.active_teams).find((graph) => graph.id === normalized || graph.id === team) ?? null;
}

/** Build teams that must approve before integration: integration reviews itself. */
export function requiredTeams(plan: ProjectPlan): TeamGraph[] {
  return buildTeamGraphs(plan.active_teams).filter((graph) => graph.id !== 'integration');
}

export function rosterFor(plan: ProjectPlan, team: string): TriadRoster | null {
  const task = findTeamTask(plan, team);
  return task ? buildTriadRoster(task) : null;
}

function envelopeToBundle(envelope: Envelope): EvidenceBundle {
  return {
    stage: envelope.stage || 'P4',
    artifacts: envelope.artifacts ?? [],
    envelopes: [envelope],
    metrics: envelope.metrics ?? { tests_passed: 0, tests_failed: 0, duration_ms: 0 },
    created_at: envelope.ended_at || new Date().toISOString(),
  };
}

function advanceToReview(run: TriadRun): TriadRun {
  let state: TriadState = run.state;
  let sendBacks = run.send_backs;

  const step = (event: Parameters<typeof applyTriadEvent>[1]): void => {
    const next = applyTriadEvent(state, event, sendBacks);
    state = next.state;
    sendBacks = next.send_backs;
  };

  if (state === 'queued') step('start');
  if (state === 'running') step('submit_specialist');
  if (state === 'refining' || state === 'sent_back') step('submit_review');

  return { ...run, state, send_backs: sendBacks, updated_at: new Date().toISOString() };
}

function markApproved(run: TriadRun): TriadRun {
  if (run.state === 'reviewing') {
    const next = applyTriadEvent(run.state, 'approve', run.send_backs);
    return { ...run, state: next.state, send_backs: next.send_backs, updated_at: new Date().toISOString() };
  }
  if (run.state === 'escalated') {
    const next = applyTriadEvent(run.state, 'waive', run.send_backs);
    return { ...run, state: next.state, send_backs: next.send_backs, updated_at: new Date().toISOString() };
  }
  return { ...run, state: 'approved', updated_at: new Date().toISOString() };
}

function markSentBack(run: TriadRun): TriadRun {
  if (run.state !== 'reviewing') return run;
  const next = applyTriadEvent(run.state, 'send_back', run.send_backs);
  return { ...run, state: next.state, send_backs: next.send_backs, updated_at: new Date().toISOString() };
}

function buildStageBundle(projectId: string, runs: TriadRun[]): EvidenceBundle {
  const envelopes = runs.map((run) => run.evidence).filter((envelope): envelope is Envelope => Boolean(envelope));
  const artifacts = envelopes.flatMap((envelope) => envelope.artifacts ?? []);
  const seen = new Set<string>();
  const uniqueArtifacts = artifacts.filter((artifact) => {
    if (seen.has(artifact.path)) return false;
    seen.add(artifact.path);
    return true;
  });

  return {
    stage: 'P4',
    artifacts: uniqueArtifacts,
    envelopes,
    metrics: envelopes.reduce(
      (total, envelope) => ({
        tests_passed: total.tests_passed + (envelope.metrics?.tests_passed ?? 0),
        tests_failed: total.tests_failed + (envelope.metrics?.tests_failed ?? 0),
        duration_ms: total.duration_ms + (envelope.metrics?.duration_ms ?? 0),
      }),
      { tests_passed: 0, tests_failed: 0, duration_ms: 0 },
    ),
    created_at: new Date().toISOString(),
  };
}

export interface TeamEvidenceResult {
  run: TriadRun;
  report: MergeReadyReport;
  all_ready: boolean;
  project_id: string;
}

/**
 * Stores a team evidence envelope, evaluates the eight merge-ready checks and
 * advances the triad state. When every required team is approved it writes the
 * P4 evidence bundle and releases the project workflow.
 */
export async function recordTeamEvidence(
  env: Env,
  projectId: string,
  team: string,
  envelope: Envelope,
  branch?: string,
): Promise<TeamEvidenceResult> {
  const stub = env.PROJECT_DO.get(env.PROJECT_DO.idFromName(projectId));
  const plan = (await stub.getPlan()) as ProjectPlan | null;
  if (!plan) throw new Error('No frozen plan; run planning before team work');

  const normalized = team === 'api' ? 'backend' : team;
  const graph = teamGraphFor(plan, normalized);
  const task = findTeamTask(plan, normalized);
  if (!graph || !task) throw new Error(`Team ${team} is not active in this plan`);

  const existing = (await stub.getTriadRun(normalized)) as TriadRun | null;
  const base =
    existing ??
    createTriadRun({
      projectId,
      task: { id: task.id, team: task.team },
      branch: branch ?? graph.branch,
    });

  const reviewing = advanceToReview(base);
  const report = evaluateMergeReady({ taskId: task.id, team: normalized, bundle: envelopeToBundle(envelope) });

  let run: TriadRun = {
    ...reviewing,
    branch: branch ?? reviewing.branch,
    evidence: envelope,
    merge_ready: report,
  };
  run = report.passed ? markApproved(run) : markSentBack(run);

  await stub.setTriadRun(run);

  const required = requiredTeams(plan);
  const runs = (await stub.getTriadRuns()) as TriadRun[];
  const approved = new Map(
    runs.filter((entry) => entry.state === 'approved' || entry.state === 'merged').map((entry) => [entry.team, entry]),
  );
  const allReady = required.every((entry) => approved.has(entry.id));

  if (allReady) {
    const teamRuns = required
      .map((entry) => approved.get(entry.id))
      .filter((entry): entry is TriadRun => Boolean(entry));
    const bundle = buildStageBundle(projectId, teamRuns);
    await stub.addEvidenceBundle('P4', bundle);
    await stub.appendEvent({
      type: 'teams_ready',
      teams: teamRuns.map((entry) => entry.team),
      tests_passed: bundle.metrics.tests_passed,
    });
    await sendWorkflowEvent(env, projectId, `teams:ready:${projectId}`, {
      teams: teamRuns.map((entry) => entry.team),
      evidence: true,
    });
    await env.DB.prepare('UPDATE projects SET state = ?, updated_at = ? WHERE id = ?')
      .bind('integrating', new Date().toISOString(), projectId)
      .run();
  }

  return { run, report, all_ready: allReady, project_id: projectId };
}

export async function listTriads(env: Env, projectId: string): Promise<{
  graphs: TeamGraph[];
  rosters: TriadRoster[];
  runs: TriadRun[];
  required: string[];
}> {
  const stub = env.PROJECT_DO.get(env.PROJECT_DO.idFromName(projectId));
  const plan = (await stub.getPlan()) as ProjectPlan | null;
  if (!plan) return { graphs: [], rosters: [], runs: [], required: [] };

  const graphs = buildTeamGraphs(plan.active_teams).filter((graph) => graph.id !== 'integration');
  const rosters = graphs
    .map((graph) => rosterFor(plan, graph.id))
    .filter((roster): roster is TriadRoster => Boolean(roster));
  const runs = (await stub.getTriadRuns()) as TriadRun[];

  return { graphs, rosters, runs, required: graphs.map((graph) => graph.id) };
}

/** Seeds queued runs so the UI can show a team before its first evidence. */
export async function seedTeamRuns(env: Env, projectId: string, plan: ProjectPlan): Promise<TriadRun[]> {
  const stub = env.PROJECT_DO.get(env.PROJECT_DO.idFromName(projectId));
  const runs: TriadRun[] = [];

  for (const graph of requiredTeams(plan)) {
    const task = findTeamTask(plan, graph.id);
    if (!task) continue;
    const existing = (await stub.getTriadRun(graph.id)) as TriadRun | null;
    if (existing) {
      runs.push(existing);
      continue;
    }
    const run = createTriadRun({ projectId, task: { id: task.id, team: task.team }, branch: graph.branch });
    await stub.setTriadRun(run);
    runs.push(run);
  }

  return runs;
}
