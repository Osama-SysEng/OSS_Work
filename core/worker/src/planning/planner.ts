import type {
  AcceptanceTest,
  LicenseReport,
  PlanTask,
  PlatformsConfig,
  ProjectPlan,
  ProjectSpec,
  ResearchReport,
  TaskSize,
} from '../types';
import { buildContracts } from './contracts';
import { buildConnectionPlan } from './connection-plan';
import { retrieveSimilar, type KnowledgeEntry } from '../services/knowledge';
import { ALL_TEAMS, resolveTemplate } from './templates';

const SIZE_HOURS: Record<TaskSize, number> = {
  small: 2,
  medium: 4,
  large: 8,
  huge: 16,
};

const BASE_TASKS: PlanTask[] = [
  {
    id: 'T-001',
    team: 'rea',
    title: 'Find 3 to 5 similar open-source projects',
    size: 'small',
    dependencies: [],
    platform: 'github',
    reason: 'Every project starts from prior art, with links and licenses verified.',
    acceptance_tests: [
      {
        id: 'T-001-AT-1',
        description: 'similar.json carries 3 to 5 candidates with confidence tags.',
        type: 'contract',
        command:
          "python3 -c \"import json; d=json.load(open('planning/similar.json')); assert 3 <= len(d['candidates']) <= 5; assert all(c['claims'] for c in d['candidates']); print('research ok')\"",
        expected: 'exit code 0 and "research ok"',
      },
    ],
  },
  {
    id: 'T-002',
    team: 'license',
    title: 'Classify every candidate as reuse or learn-only',
    size: 'small',
    dependencies: ['T-001'],
    platform: 'github',
    reason: 'Code may be reused only under MIT, Apache-2.0, BSD or ISC; otherwise learn-only.',
    acceptance_tests: [
      {
        id: 'T-002-AT-1',
        description: 'Every candidate has a verdict and a reason.',
        type: 'contract',
        command:
          "python3 -c \"import json; d=json.load(open('planning/license-verdicts.json')); assert d['verdicts']; assert all(v['verdict'] in ('reuse','learn_only') for v in d['verdicts']); print('licenses ok')\"",
        expected: 'exit code 0 and "licenses ok"',
      },
    ],
  },
  {
    id: 'T-010',
    team: 'architecture',
    title: 'Freeze folder layout, OpenAPI, schema, tokens and task graph',
    size: 'small',
    dependencies: ['T-002'],
    platform: 'github',
    reason: 'Contracts must be frozen before any build task starts.',
    acceptance_tests: [
      {
        id: 'T-010-AT-1',
        description: 'OpenAPI and tasks.json parse, and the graph is acyclic.',
        type: 'contract',
        command: 'python3 -m pytest tests/acceptance/test_contracts.py -q',
        expected: '0 failed tests',
      },
    ],
  },
];

function slugify(spec: ProjectSpec, projectId: string): string {
  const ascii = spec.goal
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return ascii || `project-${projectId.slice(0, 8)}`;
}

function withIds(task: PlanTask): PlanTask {
  return {
    ...task,
    acceptance_tests: task.acceptance_tests.map((test, index) => ({
      ...test,
      id: test.id || `${task.id}-AT-${index + 1}`,
    })),
  };
}

export function planProject(input: {
  projectId: string;
  spec: ProjectSpec;
  research: ResearchReport;
  licenses: LicenseReport;
  registry: PlatformsConfig;
  /** M9: the account's knowledge base history, when available. */
  knowledge?: KnowledgeEntry[];
}): ProjectPlan {
  const { projectId, spec, research, licenses, registry } = input;
  const template = resolveTemplate(spec);
  const slug = slugify(spec, projectId);

  const tasks: PlanTask[] = BASE_TASKS.map(withIds);

  // Build tasks, one per activated team.
  template.teams.forEach((team, index) => {
    const id = `T-${100 + index * 10}`;
    tasks.push(
      withIds({
        id,
        team: team.team,
        title: team.title,
        size: team.size,
        dependencies: ['T-010'],
        platform: team.platform,
        reason: team.reason,
        acceptance_tests: team.tests.map((test, testIndex) => ({
          ...test,
          id: `${id}-AT-${testIndex + 1}`,
        })),
      }),
    );
  });

  const buildTaskIds = tasks.filter((task) => /^T-1\d0$/.test(task.id)).map((task) => task.id);

  tasks.push(
    withIds({
      id: 'T-190',
      team: 'integration',
      title: 'Merge team branches against the frozen contracts',
      size: 'medium',
      dependencies: buildTaskIds,
      platform: 'github',
      reason: 'Integration owns the green main branch and the clean-checkout CI run.',
      acceptance_tests: [
        {
          id: 'T-190-AT-1',
          description: 'A clean checkout builds and tests with no local state.',
          type: 'integration',
          command: 'git clean -xdf && npm ci && npm run build && npm test',
          expected: 'exit code 0 from a clean checkout',
        },
      ],
    }),
    withIds({
      id: 'T-200',
      team: 'security',
      title: 'Scan code, secrets, dependencies and containers',
      size: 'medium',
      dependencies: ['T-190'],
      platform: 'github',
      reason: 'No high or critical finding may remain before QA.',
      acceptance_tests: [
        {
          id: 'T-200-AT-1',
          description: 'Gitleaks finds no secrets.',
          type: 'security',
          command: 'gitleaks detect --no-git --redact --exit-code 1',
          expected: 'exit code 0, no findings',
        },
        {
          id: 'T-200-AT-2',
          description: 'Semgrep and Trivy report no high or critical findings.',
          type: 'security',
          command: 'semgrep ci --config p/default && trivy fs --exit-code 1 --severity HIGH,CRITICAL .',
          expected: 'exit code 0',
        },
      ],
    }),
    withIds({
      id: 'T-210',
      team: 'qa',
      title: 'Run end-to-end, API and load acceptance tests',
      size: 'medium',
      dependencies: ['T-200'],
      platform: 'github',
      reason: 'The contract and the user flows must pass from a clean checkout.',
      acceptance_tests: [
        {
          id: 'T-210-AT-1',
          description: 'Generated contract tests pass.',
          type: 'contract',
          command: 'python3 -m pytest tests/acceptance/test_contracts.py -q',
          expected: '0 failed tests',
        },
        {
          id: 'T-210-AT-2',
          description: 'End-to-end flows pass against the running app.',
          type: 'e2e',
          command: 'npx playwright test tests/acceptance --reporter=line',
          expected: 'all tests pass',
        },
      ],
    }),
    withIds({
      id: 'T-300',
      team: 'docs',
      title: 'Write the README, run instructions and credits',
      size: 'small',
      dependencies: ['T-210'],
      platform: 'github',
      reason: 'Every deliverable states what it does, how to run it and how to test it.',
      acceptance_tests: [
        {
          id: 'T-300-AT-1',
          description: 'README covers purpose, run, test and credits.',
          type: 'contract',
          command:
            "python3 -c \"import pathlib; t=pathlib.Path('README.md').read_text(encoding='utf-8').lower(); assert all(k in t for k in ['run','test','license']); print('readme ok')\"",
          expected: 'exit code 0 and "readme ok"',
        },
      ],
    }),
  );

  if (template.id !== 'data' && template.id !== 'automation') {
    tasks.push(
      withIds({
        id: 'T-310',
        team: 'deploy',
        title: 'Deploy to the card-free target and run a health check',
        size: 'small',
        dependencies: ['T-300'],
        platform: template.id === 'flutter' ? 'github' : 'cloudflare',
        reason: 'The deliverable is live, or an installable artifact exists.',
        acceptance_tests: [
          {
            id: 'T-310-AT-1',
            description: 'The deployment answers a health check.',
            type: 'integration',
            command:
              template.id === 'flutter'
                ? 'test -f build/app/outputs/flutter-apk/app-debug.apk'
                : 'curl -fsS "$DEPLOYMENT_URL/health"',
            expected: 'exit code 0',
          },
        ],
      }),
    );
  }

  if (template.id !== 'data' && template.id !== 'automation' && template.id !== 'generic') {
    tasks.push(
      withIds({
        id: 'T-400',
        team: 'social',
        title: 'Prepare the Arabic and English release package',
        size: 'small',
        dependencies: tasks.some((task) => task.id === 'T-310') ? ['T-310'] : ['T-300'],
        platform: 'linkedin',
        reason: 'Release material waits for Gate B; publishing never happens without consent.',
        acceptance_tests: [
          {
            id: 'T-400-AT-1',
            description: 'Release package has both languages and a repo link.',
            type: 'contract',
            command:
              "python3 -c \"import pathlib; t=pathlib.Path('release/linkedin.md').read_text(encoding='utf-8'); assert 'github.com' in t; print('release ok')\"",
            expected: 'exit code 0 and "release ok"',
          },
        ],
      }),
    );
  }

  const active_teams = Array.from(new Set(tasks.map((task) => task.team)));
  const skipped_teams = ALL_TEAMS.filter((team) => !active_teams.includes(team));

  const { eta_hours, critical_path } = computeSchedule(tasks);

  const contracts = buildContracts({ spec, template, tasks, research, licenses, slug });
  const connection_plan = buildConnectionPlan(projectId, spec, template, registry);

  // M9 (brief 8.10): seed the plan from similar past projects when the
  // knowledge base has any. Deterministic ranking; failures stay visible so
  // recurring mistakes are as available as proven ones.
  const similar = input.knowledge?.length
    ? retrieveSimilar(input.knowledge, { taskType: spec.type, tags: [spec.project_type, spec.platform] }, 3)
    : [];

  return {
    project_id: projectId,
    tasks,
    contracts,
    active_teams,
    skipped_teams,
    eta_hours,
    critical_path,
    connection_plan,
    research,
    licenses,
    created_at: new Date().toISOString(),
    ...(similar.length > 0
      ? {
          knowledge_refs: similar.map((entry) => ({
            project_id: entry.project_id,
            task_type: entry.task_type,
            outcome: entry.outcome,
          })),
        }
      : {}),
  };
}

/** Longest path through the task graph, in hours. Also returns the path. */
export function computeSchedule(tasks: PlanTask[]): { eta_hours: number; critical_path: string[] } {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const memo = new Map<string, { hours: number; path: string[] }>();

  const visit = (id: string, stack: Set<string>): { hours: number; path: string[] } => {
    const cached = memo.get(id);
    if (cached) return cached;

    const task = byId.get(id);
    if (!task) return { hours: 0, path: [] };
    if (stack.has(id)) {
      throw new Error(`Task graph has a cycle at ${id}`);
    }

    stack.add(id);
    let best = { hours: 0, path: [] as string[] };
    for (const dependency of task.dependencies) {
      const result = visit(dependency, stack);
      if (result.hours > best.hours) best = result;
    }
    stack.delete(id);

    const value = {
      hours: best.hours + SIZE_HOURS[task.size],
      path: [...best.path, id],
    };
    memo.set(id, value);
    return value;
  };

  let best = { hours: 0, path: [] as string[] };
  for (const task of tasks) {
    const result = visit(task.id, new Set());
    if (result.hours > best.hours) best = result;
  }

  return { eta_hours: best.hours, critical_path: best.path };
}

export { slugify, SIZE_HOURS };
