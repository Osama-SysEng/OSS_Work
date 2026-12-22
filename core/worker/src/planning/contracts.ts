import type {
  AcceptanceTest,
  Contracts,
  LicenseReport,
  PlanTask,
  ProjectSpec,
  ResearchReport,
} from '../types';
import type { ProjectTemplate } from './templates';

interface ContractInput {
  spec: ProjectSpec;
  template: ProjectTemplate;
  tasks: PlanTask[];
  research: ResearchReport;
  licenses: LicenseReport;
  slug: string;
}

const quote = (value: string): string => JSON.stringify(value);

const FEATURE_PATHS: Array<{ match: RegExp; path: string; methods: string[]; summary: string }> = [
  { match: /login|auth|signup|account/i, path: '/api/v1/auth/login', methods: ['post'], summary: 'Exchange credentials for a session.' },
  { match: /signup|register|account/i, path: '/api/v1/auth/register', methods: ['post'], summary: 'Create an account.' },
  { match: /order|checkout|cart/i, path: '/api/v1/orders', methods: ['get', 'post'], summary: 'List or place orders.' },
  { match: /menu|product|catalog|shop|store/i, path: '/api/v1/products', methods: ['get'], summary: 'List catalogue items.' },
  { match: /search/i, path: '/api/v1/search', methods: ['get'], summary: 'Search the catalogue.' },
  { match: /admin|dashboard/i, path: '/api/v1/admin/summary', methods: ['get'], summary: 'Read the admin summary.' },
  { match: /booking|reservation|appointment/i, path: '/api/v1/bookings', methods: ['get', 'post'], summary: 'List or create bookings.' },
  { match: /inventory|stock/i, path: '/api/v1/inventory', methods: ['get'], summary: 'Read stock levels.' },
  { match: /notification|alert/i, path: '/api/v1/notifications', methods: ['get'], summary: 'List notifications.' },
  { match: /upload|attachment|file/i, path: '/api/v1/uploads', methods: ['post'], summary: 'Upload a file.' },
  { match: /export/i, path: '/api/v1/exports', methods: ['post'], summary: 'Request a data export.' },
  { match: /report|analytic/i, path: '/api/v1/reports', methods: ['get'], summary: 'Read reports.' },
  { match: /contact|message/i, path: '/api/v1/contact', methods: ['post'], summary: 'Send a contact message.' },
];

function featurePaths(spec: ProjectSpec): typeof FEATURE_PATHS {
  const selected = FEATURE_PATHS.filter((entry) =>
    spec.features.some((feature) => entry.match.test(feature)),
  );

  // Always expose at least one resource so the contract is never empty.
  if (selected.length === 0) {
    selected.push({ match: /.*/, path: '/api/v1/items', methods: ['get', 'post'], summary: 'List or create items.' });
  }

  const seen = new Set<string>();
  return selected.filter((entry) => {
    if (seen.has(entry.path)) return false;
    seen.add(entry.path);
    return true;
  });
}

function openapi(spec: ProjectSpec, slug: string): string {
  const paths = featurePaths(spec);
  const lines: string[] = [
    'openapi: 3.0.3',
    'info:',
    `  title: ${quote(spec.goal || 'OSS Work project')}`,
    '  version: "1.0.0"',
    `  description: ${quote(`Frozen contract for ${slug}. Generated at P3 before any code.`)}`,
    'servers:',
    '  - url: http://localhost:8080',
    '    description: Local development',
    'paths:',
    '  /health:',
    '    get:',
    '      summary: "Liveness probe"',
    '      operationId: "getHealth"',
    '      responses:',
    "        '200':",
    '          description: "Service is healthy"',
    '          content:',
    '            application/json:',
    '              schema:',
    "                $ref: '#/components/schemas/Health'",
  ];

  for (const entry of paths) {
    lines.push(`  ${entry.path}:`);
    for (const method of entry.methods) {
      const isWrite = method !== 'get';
      lines.push(`    ${method}:`);
      lines.push(`      summary: ${quote(entry.summary)}`);
      lines.push(`      operationId: ${quote(`${method}${entry.path.replace(/[^a-zA-Z0-9]/g, '_')}`)}`);
      if (isWrite) {
        lines.push('      requestBody:');
        lines.push('        required: true');
        lines.push('        content:');
        lines.push('          application/json:');
        lines.push('            schema:');
        lines.push("              $ref: '#/components/schemas/Resource'");
      }
      lines.push('      responses:');
      const okCode = isWrite ? '201' : '200';
      lines.push(`        '${okCode}':`);
      lines.push('          description: "Success"');
      lines.push('          content:');
      lines.push('            application/json:');
      lines.push('              schema:');
      lines.push("                $ref: '#/components/schemas/Resource'");
      lines.push("        '400':");
      lines.push('          description: "Validation error"');
      lines.push('          content:');
      lines.push('            application/json:');
      lines.push('              schema:');
      lines.push("                $ref: '#/components/schemas/Error'");
    }
  }

  lines.push(
    'components:',
    '  schemas:',
    '    Health:',
    '      type: object',
    '      required: [status]',
    '      properties:',
    '        status:',
    '          type: string',
    '          enum: [ok, degraded, down]',
    '    Error:',
    '      type: object',
    '      required: [error]',
    '      properties:',
    '        error:',
    '          type: string',
    '        code:',
    '          type: integer',
    '    Resource:',
    '      type: object',
    '      additionalProperties: true',
    '      properties:',
    '        id:',
    '          type: string',
    '        created_at:',
    '          type: string',
    '          format: date-time',
  );

  return `${lines.join('\n')}\n`;
}

const TABLE_COLUMNS: Record<string, string[]> = {
  accounts: [
    'email TEXT NOT NULL UNIQUE',
    'password_hash TEXT NOT NULL',
    "role TEXT NOT NULL DEFAULT 'user'",
  ],
  products: ['name TEXT NOT NULL', 'description TEXT', 'price_cents INTEGER NOT NULL CHECK (price_cents >= 0)'],
  orders: ['account_id TEXT', "status TEXT NOT NULL DEFAULT 'pending'", 'total_cents INTEGER NOT NULL DEFAULT 0'],
  order_items: ['order_id TEXT NOT NULL', 'product_id TEXT NOT NULL', 'quantity INTEGER NOT NULL CHECK (quantity > 0)'],
  sessions: ['account_id TEXT NOT NULL', 'token_hash TEXT NOT NULL UNIQUE', 'expires_at TEXT NOT NULL'],
  items: ['owner_id TEXT', 'title TEXT NOT NULL', 'body TEXT'],
  resources: ['owner_id TEXT', 'name TEXT NOT NULL', 'payload TEXT'],
  api_keys: ['account_id TEXT NOT NULL', 'key_hash TEXT NOT NULL UNIQUE', 'scopes TEXT NOT NULL'],
  audit_log: ['actor_id TEXT', 'action TEXT NOT NULL', 'target TEXT', 'metadata TEXT'],
  devices: ['account_id TEXT NOT NULL', 'platform TEXT NOT NULL', 'push_token TEXT'],
  records: ['owner_id TEXT', 'title TEXT NOT NULL', 'payload TEXT'],
  sync_log: ['device_id TEXT NOT NULL', 'cursor TEXT', 'synced_at TEXT'],
  runs: ['workflow TEXT NOT NULL', "status TEXT NOT NULL DEFAULT 'queued'", 'started_at TEXT', 'ended_at TEXT'],
  schedules: ['workflow TEXT NOT NULL', 'cron TEXT NOT NULL', 'timezone TEXT NOT NULL'],
  events: ['run_id TEXT', 'kind TEXT NOT NULL', 'payload TEXT'],
  idempotency_keys: ['key TEXT NOT NULL UNIQUE', 'result TEXT', 'created_at TEXT NOT NULL'],
  datasets: ['name TEXT NOT NULL', 'source TEXT NOT NULL', 'license TEXT'],
  sources: ['name TEXT NOT NULL', 'uri TEXT', 'retrieved_at TEXT'],
  results: ['run_id TEXT', 'metric TEXT', 'value REAL'],
};

function schemaSql(spec: ProjectSpec, templates: string[]): string {
  const tables = Array.from(new Set(['schema_migrations', ...templates]));
  const chunks: string[] = [
    '-- Frozen at P3. Apply with: sqlite3 app.db < contracts/schema.sql',
    'PRAGMA journal_mode = WAL;',
    'PRAGMA foreign_keys = ON;',
    '',
    'CREATE TABLE IF NOT EXISTS schema_migrations (',
    '  version INTEGER PRIMARY KEY,',
    '  applied_at TEXT NOT NULL DEFAULT (datetime(\'now\'))',
    ');',
    '',
  ];

  for (const table of tables) {
    if (table === 'schema_migrations') continue;
    const columns = ['id TEXT PRIMARY KEY', ...(TABLE_COLUMNS[table] ?? ['name TEXT NOT NULL']), "created_at TEXT NOT NULL DEFAULT (datetime('now'))", "updated_at TEXT NOT NULL DEFAULT (datetime('now'))"];
    chunks.push(`CREATE TABLE IF NOT EXISTS ${table} (${columns.map((column) => `  ${column}`).join(',\n')});`);
    chunks.push(`CREATE INDEX IF NOT EXISTS idx_${table}_created_at ON ${table}(created_at);`);
    chunks.push('');
  }

  if (tables.includes('orders') && tables.includes('order_items')) {
    chunks.push(
      'CREATE INDEX IF NOT EXISTS idx_orders_account ON orders(account_id);',
      'CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);',
      '',
    );
  }

  if (spec.languages.includes('ar')) {
    chunks.push('-- Arabic content is stored as UTF-8 text; the UI handles direction, not the database.');
  }

  return chunks.join('\n');
}

function tokens(spec: ProjectSpec): Record<string, unknown> {
  const design = spec.design_preferences.join(' ').toLowerCase();
  let palette = {
    background: '#0B0F14',
    surface: '#111827',
    text: '#F8FAFC',
    muted: '#94A3B8',
    accent: '#4F8CFF',
    danger: '#F87171',
  };

  if (/warm|friendly|bakery|food|cozy/.test(design)) {
    palette = {
      background: '#FFF8F0',
      surface: '#FFFFFF',
      text: '#2B2118',
      muted: '#7A6A5A',
      accent: '#E07A5F',
      danger: '#B42318',
    };
  } else if (/formal|corporate|enterprise|bank/.test(design)) {
    palette = {
      background: '#F8FAFC',
      surface: '#FFFFFF',
      text: '#0F172A',
      muted: '#64748B',
      accent: '#1D4ED8',
      danger: '#B91C1C',
    };
  } else if (/minimal|clean|modern/.test(design)) {
    palette = {
      background: '#FFFFFF',
      surface: '#F4F4F5',
      text: '#18181B',
      muted: '#71717A',
      accent: '#2563EB',
      danger: '#DC2626',
    };
  }

  return {
    color: palette,
    font: {
      family: spec.languages.includes('ar')
        ? '"IBM Plex Sans Arabic", "Noto Kufi Arabic", system-ui, sans-serif'
        : 'Inter, system-ui, sans-serif',
      scale: { sm: '0.875rem', md: '1rem', lg: '1.25rem', xl: '2rem' },
    },
    space: { xs: '4px', sm: '8px', md: '16px', lg: '24px', xl: '40px' },
    radius: { sm: '6px', md: '12px', lg: '20px' },
    direction: spec.languages.includes('ar') ? 'rtl' : 'ltr',
    languages: spec.languages,
  };
}

function envExample(template: ProjectTemplate): string {
  const lines = [
    '# Placeholders only. Never commit real secrets.',
    '# The runner injects values per job; Gitleaks fails the build on a real secret.',
    '',
    'NODE_ENV=development',
    ...template.env.map((name) => `${name}=`),
    '',
    '# Optional model providers are configured once in the Connect window,',
    '# not in this file.',
  ];
  return `${lines.join('\n')}\n`;
}

function specMd(spec: ProjectSpec): string {
  const list = (values: string[]): string => (values.length > 0 ? values.join(', ') : 'none');
  return [
    `# ${spec.goal}`,
    '',
    `- **Users:** ${spec.users || 'unspecified'}`,
    `- **Core features:** ${list(spec.features)}`,
    `- **Out of scope:** ${list(spec.out_of_scope)}`,
    `- **Platform:** ${spec.platform || 'unspecified'} (${spec.project_type || 'unspecified'})`,
    `- **Data sources:** ${list(spec.data_sources)}`,
    `- **Auth and roles:** ${list(spec.auth_roles)}`,
    `- **Design preferences:** ${list(spec.design_preferences)}`,
    `- **Languages:** ${list(spec.languages)}`,
    `- **Integrations:** ${list(spec.integrations)}`,
    `- **Deployment target:** ${spec.deployment_target || 'unspecified'}`,
    `- **Success criteria:** ${list(spec.success_criteria)}`,
    '',
    'Frozen at P3. Changes require a versioned change request approved by the CTO.',
    '',
  ].join('\n');
}

function architectureMd(spec: ProjectSpec, template: ProjectTemplate, slug: string): string {
  const teams = Array.from(new Set(template.teams.map((team) => team.team)));
  return [
    `# Architecture: ${slug}`,
    '',
    `Template: **${template.label}** (\`${template.id}\`).`,
    '',
    '## Stack',
    ...template.stack.map((item) => `- ${item}`),
    '',
    '## Folder layout',
    ...template.folders.map((folder) => `- \`${folder}\``),
    '',
    '## Teams',
    ...teams.map((team) => `- ${team}`),
    '',
    '## Data flow',
    '1. The client calls the frozen OpenAPI contract.',
    '2. The service validates input, enforces roles and writes through the schema.',
    '3. Every response uses the shared error envelope (`{ error, code }`).',
    '4. Acceptance tests run from a clean checkout in the runner.',
    '',
    '## Non-negotiables',
    `- Contract files are frozen: ${template.folders.includes('contracts') ? 'contracts/' : 'contracts/'}`,
    '- No secrets in code, fixtures, logs or CI files.',
    '- Reuse only permissive licenses; keep attribution.',
    `- RTL-ready when Arabic is in scope: ${spec.languages.includes('ar') ? 'yes' : 'no'}.`,
    '',
  ].join('\n');
}

function playwrightSpec(): string {
  return `import { test, expect } from '@playwright/test';

const baseURL = process.env.BASE_URL ?? 'http://localhost:5173';

test('home page renders with a heading and a document language', async ({ page }) => {
  await page.goto(baseURL);
  await expect(page.locator('h1').first()).toBeVisible();
  const lang = await page.locator('html').getAttribute('lang');
  expect(lang === 'ar' || lang === 'en').toBeTruthy();
});

test('the primary action is reachable', async ({ page }) => {
  await page.goto(baseURL);
  const action = page.locator('a, button').first();
  await expect(action).toBeVisible();
});
`;
}

function postmanCollection(spec: ProjectSpec): string {
  const paths = featurePaths(spec);
  const items = paths.map((entry) => ({
    name: entry.summary,
    request: {
      method: entry.methods.includes('post') ? 'POST' : 'GET',
      header: [{ key: 'Content-Type', value: 'application/json' }],
      url: {
        raw: `{{baseUrl}}${entry.path}`,
        host: ['{{baseUrl}}'],
        path: entry.path.split('/').filter(Boolean),
      },
      ...(entry.methods.includes('post')
        ? { body: { mode: 'raw', raw: JSON.stringify({ name: 'sample' }) } }
        : {}),
    },
    event: [
      {
        listen: 'test',
        script: {
          exec: [
            'pm.test("status is below 500", function () {',
            '  pm.expect(pm.response.code).to.be.below(500);',
            '});',
          ],
        },
      },
    ],
  }));

  return JSON.stringify(
    {
      info: {
        name: `OSS Work acceptance: ${spec.project_type || 'project'}`,
        schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
      },
      variable: [{ key: 'baseUrl', value: 'http://localhost:8080' }],
      item: [
        {
          name: 'Health',
          request: { method: 'GET', url: { raw: '{{baseUrl}}/health', host: ['{{baseUrl}}'], path: ['health'] } },
          event: [
            {
              listen: 'test',
              script: {
                exec: [
                  'pm.test("health is 200", function () { pm.response.to.have.status(200); });',
                ],
              },
            },
          ],
        },
        ...items,
      ],
    },
    null,
    2,
  );
}

function contractTest(spec: ProjectSpec, tasks: PlanTask[]): string {
  return `"""Runnable acceptance tests generated from the frozen contracts."""

import json
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]


def test_openapi_has_health_and_features():
    document = yaml.safe_load((ROOT / "contracts" / "openapi.yaml").read_text(encoding="utf-8"))
    assert document["openapi"].startswith("3.")
    assert "/health" in document["paths"]
    assert len(document["paths"]) >= 2, ${JSON.stringify(spec.features)}


def test_task_graph_is_acyclic_and_complete():
    graph = json.loads((ROOT / "contracts" / "tasks.json").read_text(encoding="utf-8"))
    tasks = graph["tasks"]
    ids = {task["id"] for task in tasks}
    assert len(ids) == len(tasks), "duplicate task ids"
    for task in tasks:
        assert task["acceptance_tests"], f"task {task['id']} has no acceptance test"
        for dependency in task["dependencies"]:
            assert dependency in ids, f"task {task['id']} depends on missing {dependency}"
    # Kahn's algorithm proves the graph has no cycle.
    incoming = {task["id"]: set(task["dependencies"]) for task in tasks}
    ready = [task_id for task_id, deps in incoming.items() if not deps]
    visited = 0
    while ready:
        current = ready.pop()
        visited += 1
        for task_id, deps in incoming.items():
            if current in deps:
                deps.discard(current)
                if not deps and task_id not in ready:
                    ready.append(task_id)
    assert visited == len(tasks), "task graph contains a cycle"


def test_licenses_are_permissive_or_learn_only():
    report = json.loads((ROOT / "planning" / "license-verdicts.json").read_text(encoding="utf-8"))
    assert report["verdicts"], "no license verdicts"
    for verdict in report["verdicts"]:
        assert verdict["verdict"] in {"reuse", "learn_only"}
        if verdict["verdict"] == "learn_only":
            assert "learn" in verdict["reason"].lower()


def test_schema_applies_without_errors():
    import sqlite3

    sql = (ROOT / "contracts" / "schema.sql").read_text(encoding="utf-8")
    connection = sqlite3.connect(":memory:")
    connection.executescript(sql)
    tables = {
        row[0]
        for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    assert "schema_migrations" in tables
`;
}

export function buildContracts(input: ContractInput): Contracts {
  const { spec, template, tasks, research, licenses, slug } = input;
  const acceptance_tests: AcceptanceTest[] = tasks.flatMap((task) => task.acceptance_tests);

  const files: Record<string, string> = {
    'tests/acceptance/web.spec.ts': playwrightSpec(),
    'tests/acceptance/api.postman_collection.json': postmanCollection(spec),
    'tests/acceptance/test_contracts.py': contractTest(spec, tasks),
  };

  return {
    spec_md: specMd(spec),
    architecture_md: architectureMd(spec, template, slug),
    openapi_yaml: openapi(spec, slug),
    schema_sql: schemaSql(spec, template.schemaTables),
    tokens_json: tokens(spec),
    env_example: envExample(template),
    tasks_json: {
      project_id: spec.id,
      slug,
      template: template.id,
      active_teams: Array.from(new Set(tasks.map((task) => task.team))),
      tasks,
      research_source: research.source,
      license_tooling: licenses.tooling,
    },
    acceptance_tests: acceptance_tests.map((test) => `${test.id}: ${test.command}`),
    files,
  };
}

export { featurePaths };
