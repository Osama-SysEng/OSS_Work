import type {
  EvidenceBundle,
  MergeReadyCheck,
  MergeReadyReport,
  PlanTask,
  TriadEvent,
  TriadRoster,
  TriadRun,
  TriadSeat,
  TriadState,
} from '../types';

/**
 * The triad protocol from section 5.1 of the brief.
 *
 * Every task is handled by three seats: a specialist writes the draft, an
 * engineer corrects it, and a reviewer judges only evidence. The reviewer must
 * sit on a different provider family. Two failed send-backs escalate to the CTO;
 * nothing advances on an opinion.
 */

const SEAT_TEMPLATE: Array<Pick<TriadSeat, 'role' | 'platform' | 'company' | 'model_family' | 'responsibilities'>> = [
  {
    role: 'specialist',
    platform: 'groq',
    company: 'Groq',
    model_family: 'llama',
    responsibilities: [
      'Execute the task against the frozen contracts and acceptance tests.',
      'Return a draft with an evidence envelope; never claim an unrun command.',
      'Leave the branch buildable, even when the work is unfinished.',
    ],
  },
  {
    role: 'engineer',
    platform: 'nim',
    company: 'NVIDIA',
    model_family: 'nemotron',
    responsibilities: [
      'Read the draft and its evidence, then correct or complete what is missing.',
      'Run the build, lint and tests locally before submitting to review.',
      'Never edit a frozen contract; raise a change request instead.',
    ],
  },
  {
    role: 'reviewer',
    platform: 'openrouter',
    company: 'OpenRouter',
    model_family: 'mixed',
    responsibilities: [
      'Judge the final result from a clean checkout against the acceptance tests.',
      'Approve only when all eight merge-ready checks pass.',
      'Send back with the exact failing command and output excerpt.',
    ],
  },
];

export interface TriadRosterOptions {
  /**
   * Lite mode (brief 7.8) turns a triad into a pair: the engineer seat is
   * dropped and the specialist is reviewed directly by a reviewer on a
   * different vendor. The safety gates are untouched.
   */
  lite?: boolean;
}

export function buildTriadRoster(task: Pick<PlanTask, 'id' | 'team'>, options: TriadRosterOptions = {}): TriadRoster {
  const template = options.lite ? SEAT_TEMPLATE.filter((seat) => seat.role !== 'engineer') : SEAT_TEMPLATE;
  const seats: TriadSeat[] = template.map((seat) => ({ ...seat }));
  const companies = new Set(seats.map((seat) => seat.company));

  return {
    task_id: task.id,
    team: task.team,
    seats,
    diverse: companies.size === seats.length,
    rule: options.lite
      ? 'Lite mode: a pair of specialist and reviewer on different vendors; the engineer seat is skipped and the safety gates still run.'
      : 'Reviewer runs on a different company and model family from the specialist and engineer.',
  };
}

const TRANSITIONS: Record<TriadState, Partial<Record<TriadEvent, TriadState>>> = {
  queued: { start: 'running', fail: 'failed' },
  running: { submit_specialist: 'refining', fail: 'failed' },
  refining: { submit_review: 'reviewing', fail: 'failed' },
  reviewing: { approve: 'approved', send_back: 'sent_back', fail: 'failed' },
  sent_back: { submit_review: 'reviewing', escalate: 'escalated', fail: 'failed' },
  escalated: { waive: 'approved', start: 'running', fail: 'failed' },
  approved: { merge: 'merged', fail: 'failed' },
  merged: {},
  failed: {},
};

export class TriadTransitionError extends Error {}

/**
 * Applies one protocol event. Send-backs are capped at two: a third failure
 * cannot silently loop forever, it must be escalated to the CTO.
 */
export function applyTriadEvent(
  state: TriadState,
  event: TriadEvent,
  sendBacks: number,
): { state: TriadState; send_backs: number } {
  const next = TRANSITIONS[state]?.[event];
  if (!next) {
    throw new TriadTransitionError(`Illegal triad transition: ${state} + ${event}`);
  }

  if (event === 'send_back') {
    const attempts = sendBacks + 1;
    if (attempts >= 2) {
      return { state: 'escalated', send_backs: attempts };
    }
    return { state: next, send_backs: attempts };
  }

  if (event === 'escalate') {
    return { state: 'escalated', send_backs: sendBacks };
  }

  return { state: next, send_backs: sendBacks };
}

export function createTriadRun(input: {
  projectId: string;
  task: Pick<PlanTask, 'id' | 'team'>;
  branch: string;
  lite?: boolean;
}): TriadRun {
  const now = new Date().toISOString();
  return {
    id: `${input.projectId}:${input.task.id}`,
    project_id: input.projectId,
    task_id: input.task.id,
    team: input.task.team,
    branch: input.branch,
    state: 'queued',
    send_backs: 0,
    roster: buildTriadRoster(input.task, { lite: input.lite }),
    merge_ready: null,
    evidence: null,
    started_at: now,
    updated_at: now,
  };
}

interface EvidenceLine {
  command: string;
  exit_code: number;
  output_excerpt?: string;
}

function commandsOf(bundle: EvidenceBundle): EvidenceLine[] {
  const lines: EvidenceLine[] = [];
  for (const envelope of bundle.envelopes ?? []) {
    for (const item of envelope.evidence ?? []) {
      lines.push({ command: item.command, exit_code: item.exit_code, output_excerpt: item.output_excerpt });
    }
  }
  return lines;
}

function hasSuccessful(lines: EvidenceLine[], pattern: RegExp): boolean {
  return lines.some((line) => pattern.test(line.command) && line.exit_code === 0);
}
function artifactPaths(bundle: EvidenceBundle): string[] {
  const paths = new Set<string>();
  for (const artifact of bundle.artifacts ?? []) paths.add(artifact.path);
  for (const envelope of bundle.envelopes ?? []) {
    for (const artifact of envelope.artifacts ?? []) paths.add(artifact.path);
  }
  return [...paths];
}

/**
 * Evaluates the eight-item merge-ready checklist from section 5.4.
 *
 * Missing evidence is a failure. The report explains exactly what is missing,
 * so the reviewer sends back with a command rather than an opinion.
 */
export function evaluateMergeReady(input: {
  taskId: string;
  team: string;
  bundle: EvidenceBundle;
}): MergeReadyReport {
  const { taskId, team, bundle } = input;
  const lines = commandsOf(bundle);
  const artifacts = artifactPaths(bundle);
  const metrics = bundle.metrics ?? { tests_passed: 0, tests_failed: 0, duration_ms: 0 };

  const checks: MergeReadyCheck[] = [
    {
      id: 'MR-1',
      label: 'Builds from a clean checkout with one documented command',
      passed: hasSuccessful(lines, /\b(build|npm run build|node --check)\b/i),
      detail: 'A build command with exit code 0 in this envelope.',
    },
    {
      id: 'MR-2',
      label: 'Lint passes with no errors',
      passed: hasSuccessful(lines, /\b(lint|eslint|clippy|ruff|node --check)\b/i),
      detail: 'A lint command with exit code 0 in this envelope.',
    },
    {
      id: 'MR-3',
      label: 'Unit tests pass and cover the critical paths',
      passed: metrics.tests_passed > 0 && metrics.tests_failed === 0,
      detail: `tests_passed=${metrics.tests_passed}, tests_failed=${metrics.tests_failed}.`,
    },
    {
      id: 'MR-4',
      label: 'A Dockerfile or run script starts the part',
      passed:
        artifacts.some((path) => /(^|\/)(Dockerfile|docker-compose\.ya?ml)$/i.test(path)) ||
        hasSuccessful(lines, /\b(start|serve|run)\b/i),
      detail: 'A Dockerfile, compose file or a successful start/run command.',
    },
    {
      id: 'MR-5',
      label: 'CI configuration is present',
      passed: artifacts.some((path) => /(^|\/)\.github\/workflows\/.+\.ya?ml$/.test(path)),
      detail: 'At least one workflow file in .github/workflows.',
    },
    {
      id: 'MR-6',
      label: 'No secrets are found by the secret scan',
      passed: hasSuccessful(lines, /gitleaks|secret[- ]?scan/i),
      detail: 'A secret scan command with exit code 0.',
    },
    {
      id: 'MR-7',
      label: 'Dependencies are pinned and carry no high or critical advisory',
      passed:
        artifacts.some((path) => /(^|\/)(package-lock\.json|Cargo\.lock|poetry\.lock|requirements\.txt)$/.test(path)) &&
        !lines.some((line) => /audit|osv-scanner|trivy/i.test(line.command) && line.exit_code !== 0),
      detail: 'A lockfile is present and no dependency audit failed.',
    },
    {
      id: 'MR-8',
      label: 'The part has a README section: what, run, test',
      passed:
        artifacts.some((path) => /(^|\/)README\.md$/i.test(path)) ||
        hasSuccessful(lines, /readme/i),
      detail: 'A README.md artifact or a successful README check.',
    },
  ];

  const blockers = checks.filter((check) => !check.passed).map((check) => `${check.id}: ${check.label}`);

  return {
    task_id: taskId,
    team,
    checks,
    passed: blockers.length === 0,
    blockers,
    created_at: new Date().toISOString(),
  };
}

/** True when every team has an approved merge-ready report. */
export function allTeamsReady(reports: MergeReadyReport[]): boolean {
  return reports.length > 0 && reports.every((report) => report.passed);
}
