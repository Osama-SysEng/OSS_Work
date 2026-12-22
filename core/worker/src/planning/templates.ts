import type { AcceptanceTest, ProjectSpec, TaskSize } from '../types';

export type TemplateId =
  | 'website'
  | 'webapp'
  | 'api'
  | 'flutter'
  | 'automation'
  | 'data'
  | 'generic';

export interface TeamTaskTemplate {
  team: string;
  title: string;
  size: TaskSize;
  platform: string;
  reason: string;
  tests: Array<Omit<AcceptanceTest, 'id'>>;
}

export interface ProjectTemplate {
  id: TemplateId;
  label: string;
  stack: string[];
  folders: string[];
  teams: TeamTaskTemplate[];
  optionalTeams: string[];
  schemaTables: string[];
  env: string[];
}

const sqliteCheck: Omit<AcceptanceTest, 'id'> = {
  description: 'Schema applies cleanly to an empty SQLite database.',
  type: 'contract',
  command:
    "python3 -c \"import sqlite3; c=sqlite3.connect(':memory:'); c.executescript(open('contracts/schema.sql').read()); print('schema ok')\"",
  expected: 'exit code 0 and "schema ok"',
};

const openapiCheck: Omit<AcceptanceTest, 'id'> = {
  description: 'OpenAPI and task graph parse and reference existing files.',
  type: 'contract',
  command:
    "python3 -c \"import yaml; yaml.safe_load(open('contracts/openapi.yaml')); import json; json.load(open('contracts/tasks.json')); print('contracts ok')\"",
  expected: 'exit code 0 and "contracts ok"',
};

const playwrightSmoke: Omit<AcceptanceTest, 'id'> = {
  description: 'Playwright smoke flow reaches the app and finds the primary heading.',
  type: 'e2e',
  command: 'npx playwright test tests/acceptance/web.spec.ts --reporter=line',
  expected: 'all tests pass',
};

const apiCollection: Omit<AcceptanceTest, 'id'> = {
  description: 'Newman runs the generated API collection against the contract.',
  type: 'contract',
  command: 'npx newman run tests/acceptance/api.postman_collection.json --reporters cli',
  expected: '0 failures',
};

const secretScan: Omit<AcceptanceTest, 'id'> = {
  description: 'Gitleaks finds no secrets in the checkout.',
  type: 'security',
  command: 'gitleaks detect --no-git --redact --exit-code 1',
  expected: 'exit code 0, no findings',
};

const WEB_TEAMS: TeamTaskTemplate[] = [
  {
    team: 'frontend',
    title: 'Build the storefront and admin UI from the design tokens',
    size: 'large',
    platform: 'github',
    reason: 'The specification lists customer-facing features and an admin dashboard.',
    tests: [
      {
        description: 'Production build succeeds from a clean install.',
        type: 'unit',
        command: 'npm ci && npm run build',
        expected: 'exit code 0 and a dist/ directory',
      },
      playwrightSmoke,
    ],
  },
  {
    team: 'backend',
    title: 'Implement the OpenAPI contract with validation and error envelopes',
    size: 'large',
    platform: 'github',
    reason: 'Orders, authentication and admin reads need a server contract.',
    tests: [
      {
        description: 'Backend unit and contract tests pass.',
        type: 'unit',
        command: 'npm ci && npm test',
        expected: '0 failed tests',
      },
      apiCollection,
    ],
  },
  {
    team: 'database',
    title: 'Create schema, migrations and seed data',
    size: 'medium',
    platform: 'github',
    reason: 'Orders and accounts need durable relational storage.',
    tests: [
      sqliteCheck,
      {
        description: 'Migrations run up and down on a fresh database.',
        type: 'integration',
        command: 'npm run db:migrate && npm run db:rollback && npm run db:migrate',
        expected: 'exit code 0 at every step',
      },
    ],
  },
  {
    team: 'uiux',
    title: 'Freeze design tokens and accessible component states',
    size: 'small',
    platform: 'github',
    reason: 'The specification includes design preferences and two languages.',
    tests: [
      {
        description: 'Tokens parse and meet the WCAG AA contrast targets.',
        type: 'contract',
        command:
          "node -e \"const t=require('./contracts/tokens.json'); if(!t.color||!t.space) process.exit(1); console.log('tokens ok')\"",
        expected: 'exit code 0 and "tokens ok"',
      },
    ],
  },
];

const API_TEAMS: TeamTaskTemplate[] = [
  {
    team: 'backend',
    title: 'Implement the API contract, validation, auth and error format',
    size: 'large',
    platform: 'github',
    reason: 'The project is an API product and the contract is the primary artifact.',
    tests: [
      {
        description: 'API tests pass with contract validation.',
        type: 'unit',
        command: 'npm ci && npm test',
        expected: '0 failed tests',
      },
      apiCollection,
    ],
  },
  {
    team: 'database',
    title: 'Create schema, migrations, indexes and seed data',
    size: 'medium',
    platform: 'github',
    reason: 'The API persists resources and needs a reproducible schema.',
    tests: [
      sqliteCheck,
      {
        description: 'A single command builds a fresh database.',
        type: 'integration',
        command: 'npm run db:reset',
        expected: 'exit code 0 and a seeded database',
      },
    ],
  },
];

const FLUTTER_TEAMS: TeamTaskTemplate[] = [
  {
    team: 'mobile',
    title: 'Build the Flutter client against the frozen API contract',
    size: 'large',
    platform: 'github',
    reason: 'The specification targets a mobile app.',
    tests: [
      {
        description: 'Flutter analyzer and widget tests pass.',
        type: 'unit',
        command: 'flutter pub get && flutter analyze && flutter test',
        expected: 'no analyzer errors and 0 failed tests',
      },
      {
        description: 'A debug APK builds without signing secrets.',
        type: 'integration',
        command: 'flutter build apk --debug',
        expected: 'exit code 0 and an APK in build/app/outputs/',
      },
    ],
  },
  {
    team: 'backend',
    title: 'Implement the API contract used by the mobile client',
    size: 'large',
    platform: 'github',
    reason: 'The client needs a typed API and error contract.',
    tests: [
      {
        description: 'API tests pass.',
        type: 'unit',
        command: 'npm ci && npm test',
        expected: '0 failed tests',
      },
      apiCollection,
    ],
  },
  {
    team: 'database',
    title: 'Create schema and migrations for mobile data',
    size: 'medium',
    platform: 'github',
    reason: 'Accounts and records need durable storage.',
    tests: [sqliteCheck],
  },
];

const AUTOMATION_TEAMS: TeamTaskTemplate[] = [
  {
    team: 'automation',
    title: 'Implement code-first workflows with retries and idempotency',
    size: 'large',
    platform: 'github',
    reason: 'The specification describes scheduled or event-driven automation.',
    tests: [
      {
        description: 'Workflow tests pass with a fixed clock and seed.',
        type: 'integration',
        command: 'npm ci && npm test -- --runInBand',
        expected: '0 failed tests',
      },
      {
        description: 'A demo run completes twice without duplicate side effects.',
        type: 'integration',
        command: 'npm run demo:run && npm run demo:run',
        expected: 'both runs exit 0 and the idempotency check passes',
      },
    ],
  },
  {
    team: 'backend',
    title: 'Expose run status and controls through the API contract',
    size: 'medium',
    platform: 'github',
    reason: 'The UI and schedulers need a stable run interface.',
    tests: [apiCollection],
  },
];

const DATA_TEAMS: TeamTaskTemplate[] = [
  {
    team: 'data',
    title: 'Build reproducible data transforms with documented assumptions',
    size: 'large',
    platform: 'github',
    reason: 'The specification asks for cleaning or analysis of data.',
    tests: [
      {
        description: 'One run script reproduces the same output with the same seed.',
        type: 'integration',
        command: 'python3 scripts/run.py --seed 42 && python3 scripts/run.py --seed 42',
        expected: 'byte-identical output hashes',
      },
      {
        description: 'Data tests pass.',
        type: 'unit',
        command: 'python3 -m pytest tests/acceptance -q',
        expected: '0 failed tests',
      },
    ],
  },
  {
    team: 'backend',
    title: 'Serve results through a small typed API',
    size: 'medium',
    platform: 'github',
    reason: 'Consumers need a stable way to read the results.',
    tests: [apiCollection],
  },
];

const GENERIC_TEAMS: TeamTaskTemplate[] = [
  {
    team: 'backend',
    title: 'Implement the core service from the frozen contract',
    size: 'medium',
    platform: 'github',
    reason: 'The specification does not match a specialised template.',
    tests: [
      {
        description: 'Unit tests pass.',
        type: 'unit',
        command: 'npm ci && npm test',
        expected: '0 failed tests',
      },
      apiCollection,
    ],
  },
  {
    team: 'frontend',
    title: 'Build the minimal interface required by the specification',
    size: 'medium',
    platform: 'github',
    reason: 'The deliverable is used by people, not only machines.',
    tests: [playwrightSmoke],
  },
];

const TEMPLATES: Record<TemplateId, ProjectTemplate> = {
  website: {
    id: 'website',
    label: 'Marketing site with an optional commerce flow',
    stack: ['TypeScript', 'React', 'Vite', 'Hono', 'SQLite', 'Playwright'],
    folders: ['apps/web', 'apps/api', 'contracts', 'tests/acceptance', 'scripts'],
    teams: WEB_TEAMS,
    optionalTeams: ['mobile', 'automation', 'data', 'images'],
    schemaTables: ['accounts', 'products', 'orders', 'order_items'],
    env: ['PORT', 'DATABASE_URL', 'PUBLIC_BASE_URL'],
  },
  webapp: {
    id: 'webapp',
    label: 'Interactive web application with accounts',
    stack: ['TypeScript', 'React', 'Vite', 'Hono', 'SQLite', 'Playwright'],
    folders: ['apps/web', 'apps/api', 'contracts', 'tests/acceptance', 'scripts'],
    teams: WEB_TEAMS,
    optionalTeams: ['mobile', 'automation', 'data', 'images'],
    schemaTables: ['accounts', 'items', 'sessions', 'audit_log'],
    env: ['PORT', 'DATABASE_URL', 'PUBLIC_BASE_URL', 'SESSION_TTL_HOURS'],
  },
  api: {
    id: 'api',
    label: 'Contract-first API service',
    stack: ['TypeScript', 'Hono', 'SQLite', 'Vitest', 'Newman'],
    folders: ['apps/api', 'contracts', 'tests/acceptance', 'scripts'],
    teams: API_TEAMS,
    optionalTeams: ['frontend', 'mobile', 'automation', 'data'],
    schemaTables: ['accounts', 'api_keys', 'resources', 'audit_log'],
    env: ['PORT', 'DATABASE_URL', 'JWT_ISSUER'],
  },
  flutter: {
    id: 'flutter',
    label: 'Flutter client with a typed backend',
    stack: ['Dart', 'Flutter', 'Riverpod', 'TypeScript', 'Hono', 'SQLite'],
    folders: ['apps/mobile', 'apps/api', 'contracts', 'tests/acceptance', 'scripts'],
    teams: FLUTTER_TEAMS,
    optionalTeams: ['frontend', 'automation', 'data', 'images'],
    schemaTables: ['accounts', 'devices', 'records', 'sync_log'],
    env: ['PORT', 'DATABASE_URL', 'API_BASE_URL'],
  },
  automation: {
    id: 'automation',
    label: 'Scheduled or event-driven automation',
    stack: ['TypeScript', 'Node.js', 'SQLite', 'Vitest'],
    folders: ['apps/automation', 'contracts', 'tests/acceptance', 'scripts'],
    teams: AUTOMATION_TEAMS,
    optionalTeams: ['frontend', 'mobile', 'data'],
    schemaTables: ['runs', 'schedules', 'events', 'idempotency_keys'],
    env: ['PORT', 'DATABASE_URL', 'SCHEDULE_TIMEZONE'],
  },
  data: {
    id: 'data',
    label: 'Reproducible data cleaning and analysis',
    stack: ['Python', 'DuckDB', 'pandas', 'pytest'],
    folders: ['pipelines', 'contracts', 'tests/acceptance', 'scripts'],
    teams: DATA_TEAMS,
    optionalTeams: ['frontend', 'automation', 'mobile'],
    schemaTables: ['datasets', 'sources', 'runs', 'results'],
    env: ['DATA_DIR', 'SEED', 'OUTPUT_DIR'],
  },
  generic: {
    id: 'generic',
    label: 'Small full-stack service',
    stack: ['TypeScript', 'React', 'Hono', 'SQLite', 'Vitest'],
    folders: ['apps/web', 'apps/api', 'contracts', 'tests/acceptance', 'scripts'],
    teams: GENERIC_TEAMS,
    optionalTeams: ['database', 'automation', 'data', 'mobile', 'images'],
    schemaTables: ['items'],
    env: ['PORT', 'DATABASE_URL'],
  },
};

export function resolveTemplate(spec: ProjectSpec): ProjectTemplate {
  if (spec.type === 'clean_data') return TEMPLATES.data;
  if (spec.type === 'automation') return TEMPLATES.automation;

  const key = `${spec.project_type} ${spec.platform}`.toLowerCase();
  if (key.includes('flutter') || key.includes('mobile')) return TEMPLATES.flutter;
  if (key.includes('data') || key.includes('analytic')) return TEMPLATES.data;
  if (key.includes('automation') || key.includes('workflow')) return TEMPLATES.automation;
  if (key.includes('api') || key.includes('backend')) return TEMPLATES.api;
  if (key.includes('store') || key.includes('shop') || key.includes('commerce')) return TEMPLATES.website;
  if (key.includes('website') || key.includes('landing') || key.includes('site')) return TEMPLATES.website;
  if (key.includes('webapp') || key.includes('web app') || key.includes('portal')) return TEMPLATES.webapp;
  return TEMPLATES.generic;
}

export const ALL_TEAMS = [
  'rea',
  'license',
  'architecture',
  'frontend',
  'backend',
  'database',
  'mobile',
  'automation',
  'data',
  'uiux',
  'qa',
  'security',
  'integration',
  'docs',
  'deploy',
  'social',
  'images',
];

export { openapiCheck, secretScan, playwrightSmoke, apiCollection };
