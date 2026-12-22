import type {
  ClaimConfidence,
  ProjectSpec,
  ResearchCandidate,
} from '../types';

/**
 * Curated open-source reference catalogue used by the REA (reverse
 * engineering) team when no network search is available.
 *
 * Honesty rules:
 * - `source` is reported as `curated_catalog`; the core never claims a live
 *   web search it did not perform.
 * - Every factual claim carries a confidence tag. Links and licenses are
 *   `observed` (they are part of this reviewed catalogue); qualitative
 *   strengths are `inferred`.
 * - A runner job re-verifies links and licenses before any code is reused.
 */

const claims = (
  link: ClaimConfidence = 'observed',
  license: ClaimConfidence = 'observed',
  features: ClaimConfidence = 'inferred',
): Record<string, ClaimConfidence> => ({ link, license, features });

const candidate = (input: Omit<ResearchCandidate, 'claims'> & { claims?: Record<string, ClaimConfidence> }): ResearchCandidate => ({
  ...input,
  claims: input.claims ?? claims(),
});

const COMMERCE: ResearchCandidate[] = [
  candidate({
    id: 'medusa',
    name: 'Medusa',
    link: 'https://github.com/medusajs/medusa',
    license: 'MIT',
    what_it_does: 'Headless commerce engine with products, carts, orders and an admin API.',
    stack: ['TypeScript', 'Node.js', 'PostgreSQL', 'REST'],
    strengths: ['Clear order and cart domain model', 'Modular modules', 'Admin API patterns'],
    gaps: ['Heavy for a single bakery', 'Plugin surface is broad'],
    borrow: ['Cart and order state machine', 'Money and tax helpers', 'Idempotent checkout flow'],
  }),
  candidate({
    id: 'vendure',
    name: 'Vendure',
    link: 'https://github.com/vendure-ecommerce/vendure',
    license: 'MIT',
    what_it_does: 'Headless commerce framework on NestJS with a GraphQL shop API.',
    stack: ['TypeScript', 'NestJS', 'GraphQL', 'PostgreSQL'],
    strengths: ['Strong domain events', 'Typed GraphQL schema', 'Order lifecycle'],
    gaps: ['GraphQL-first may not fit a small REST site'],
    borrow: ['Order state machine', 'Promotion rules', 'Plugin boundaries'],
  }),
  candidate({
    id: 'saleor',
    name: 'Saleor',
    link: 'https://github.com/saleor/saleor',
    license: 'BSD-3-Clause',
    what_it_does: 'GraphQL-first e-commerce platform with checkout and payments.',
    stack: ['Python', 'Django', 'GraphQL', 'PostgreSQL'],
    strengths: ['Mature checkout', 'Permission model', 'API documentation'],
    gaps: ['Python stack', 'Large surface area'],
    borrow: ['Checkout flow', 'Permission model', 'Webhook contract'],
  }),
  candidate({
    id: 'nextjs-commerce',
    name: 'Next.js Commerce',
    link: 'https://github.com/vercel/commerce',
    license: 'MIT',
    what_it_does: 'Storefront starter with product listing, cart and checkout screens.',
    stack: ['TypeScript', 'Next.js', 'React', 'Tailwind'],
    strengths: ['Small readable storefront', 'Accessible product cards', 'Fast page patterns'],
    gaps: ['Tied to a commerce backend', 'No admin surface'],
    borrow: ['Product grid layout', 'Cart drawer UX', 'Empty and loading states'],
  }),
  candidate({
    id: 'astro',
    name: 'Astro',
    link: 'https://github.com/withastro/astro',
    license: 'MIT',
    what_it_does: 'Content-first web framework with islands and static output.',
    stack: ['TypeScript', 'Vite', 'Node.js'],
    strengths: ['Fast static pages', 'Small client payload', 'Simple routing'],
    gaps: ['Not a full app framework', 'Less suited to dashboards'],
    borrow: ['Static-first routing', 'Image handling', 'Content collections'],
  }),
];

const API: ResearchCandidate[] = [
  candidate({
    id: 'hono',
    name: 'Hono',
    link: 'https://github.com/honojs/hono',
    license: 'MIT',
    what_it_does: 'Small web framework that runs on Workers, Node and Deno.',
    stack: ['TypeScript', 'Web Standards', 'Cloudflare Workers'],
    strengths: ['Tiny footprint', 'Typed routes', 'Edge-ready'],
    gaps: ['Fewer batteries than NestJS', 'No built-in ORM'],
    borrow: ['Router composition', 'Middleware ordering', 'Typed context'],
  }),
  candidate({
    id: 'fastapi',
    name: 'FastAPI',
    link: 'https://github.com/fastapi/fastapi',
    license: 'MIT',
    what_it_does: 'Python API framework with validation and OpenAPI generation.',
    stack: ['Python', 'Pydantic', 'Starlette'],
    strengths: ['Contract-first by default', 'Clear dependency injection', 'OpenAPI output'],
    gaps: ['Python runtime in a JS-first factory'],
    borrow: ['Schema-driven validation', 'Error envelope', 'Dependency injection'],
  }),
  candidate({
    id: 'nestjs',
    name: 'NestJS',
    link: 'https://github.com/nestjs/nest',
    license: 'MIT',
    what_it_does: 'Structured Node.js framework with modules, DI and guards.',
    stack: ['TypeScript', 'Node.js', 'Express/Fastify'],
    strengths: ['Clear module boundaries', 'Guards and pipes', 'Testing story'],
    gaps: ['Heavy for small services', 'Decorator-heavy'],
    borrow: ['Module boundaries', 'Guard-based auth', 'Validation pipes'],
  }),
  candidate({
    id: 'supabase',
    name: 'Supabase',
    link: 'https://github.com/supabase/supabase',
    license: 'Apache-2.0',
    what_it_does: 'Postgres platform with auth, storage and row-level security.',
    stack: ['PostgreSQL', 'TypeScript', 'Go', 'Elixir'],
    strengths: ['RLS patterns', 'Auth flows', 'Generated types'],
    gaps: ['Hosted auth couples the app', 'Operational complexity'],
    borrow: ['Row-level security policies', 'Auth session model', 'Type generation'],
  }),
  candidate({
    id: 'pocketbase',
    name: 'PocketBase',
    link: 'https://github.com/pocketbase/pocketbase',
    license: 'MIT',
    what_it_does: 'Single-binary backend with SQLite, auth and realtime APIs.',
    stack: ['Go', 'SQLite'],
    strengths: ['One-command run', 'Simple auth', 'Small deployment'],
    gaps: ['Go extension model', 'Limited horizontal scale'],
    borrow: ['Single-binary delivery', 'Auth rules', 'Realtime subscriptions'],
  }),
];

const DATA: ResearchCandidate[] = [
  candidate({
    id: 'duckdb',
    name: 'DuckDB',
    link: 'https://github.com/duckdb/duckdb',
    license: 'MIT',
    what_it_does: 'In-process analytical database for CSV, Parquet and SQL.',
    stack: ['C++', 'Python', 'SQL'],
    strengths: ['Zero-server analytics', 'Fast columnar scans', 'Readable SQL'],
    gaps: ['Not an OLTP store', 'Single-writer model'],
    borrow: ['CSV ingest patterns', 'Deterministic queries', 'Export helpers'],
  }),
  candidate({
    id: 'polars',
    name: 'Polars',
    link: 'https://github.com/pola-rs/polars',
    license: 'MIT',
    what_it_does: 'Columnar dataframes with lazy execution and strict schemas.',
    stack: ['Rust', 'Python'],
    strengths: ['Lazy plans', 'Strict typing', 'Fast group-bys'],
    gaps: ['Different API from pandas', 'Smaller ecosystem'],
    borrow: ['Schema-first transforms', 'Lazy pipelines', 'Null handling'],
  }),
  candidate({
    id: 'pandas',
    name: 'pandas',
    link: 'https://github.com/pandas-dev/pandas',
    license: 'BSD-3-Clause',
    what_it_does: 'Dataframes and time-series tooling for Python.',
    stack: ['Python', 'NumPy'],
    strengths: ['Ubiquitous', 'Rich IO readers', 'Tested behaviour'],
    gaps: ['Memory heavy at scale', 'Loose typing'],
    borrow: ['IO readers', 'Reshaping patterns', 'Test fixtures'],
  }),
  candidate({
    id: 'dbt-core',
    name: 'dbt Core',
    link: 'https://github.com/dbt-labs/dbt-core',
    license: 'Apache-2.0',
    what_it_does: 'SQL transformation framework with models, tests and docs.',
    stack: ['Python', 'SQL', 'Jinja'],
    strengths: ['Testable SQL models', 'Lineage docs', 'Seed data'],
    gaps: ['Adds a toolchain', 'Jinja complexity'],
    borrow: ['Model tests', 'Seed conventions', 'Lineage output'],
  }),
];

const AUTOMATION: ResearchCandidate[] = [
  candidate({
    id: 'activepieces',
    name: 'Activepieces',
    link: 'https://github.com/activepieces/activepieces',
    license: 'MIT',
    what_it_does: 'Open-source automation builder with typed pieces and flows.',
    stack: ['TypeScript', 'NestJS', 'React', 'PostgreSQL'],
    strengths: ['Typed connectors', 'Visual flow model', 'Retry semantics'],
    gaps: ['Large install', 'Visual editor dependence'],
    borrow: ['Piece contract', 'Retry and idempotency', 'Run log shape'],
  }),
  candidate({
    id: 'huginn',
    name: 'Huginn',
    link: 'https://github.com/huginn/huginn',
    license: 'MIT',
    what_it_does: 'Self-hosted agents that watch events and trigger actions.',
    stack: ['Ruby', 'Rails', 'PostgreSQL'],
    strengths: ['Event and agent model', 'Scheduling primitives', 'Mature behaviour'],
    gaps: ['Ruby stack', 'Dated UI'],
    borrow: ['Agent event model', 'Schedule definitions', 'Deduplication'],
  }),
  candidate({
    id: 'windmill',
    name: 'Windmill',
    link: 'https://github.com/windmill-labs/windmill',
    license: 'AGPL-3.0',
    what_it_does: 'Script-first workflow engine with schedules and approvals.',
    stack: ['Rust', 'TypeScript', 'Svelte', 'PostgreSQL'],
    strengths: ['Strong scheduler', 'Approval steps', 'Script isolation'],
    gaps: ['AGPL obligations', 'Operationally heavy'],
    borrow: ['Approval step model', 'Schedule syntax', 'Run history'],
  }),
  candidate({
    id: 'n8n',
    name: 'n8n',
    link: 'https://github.com/n8n-io/n8n',
    license: 'Sustainable Use License',
    what_it_does: 'Workflow automation with nodes and a visual editor.',
    stack: ['TypeScript', 'Node.js', 'Vue'],
    strengths: ['Huge node catalogue', 'Strong UX'],
    gaps: ['Not an OSI license', 'Restrictions on resale'],
    borrow: ['Node contract ideas only'],
    claims: claims('observed', 'observed', 'inferred'),
  }),
];

const MOBILE: ResearchCandidate[] = [
  candidate({
    id: 'flutter-samples',
    name: 'Flutter samples',
    link: 'https://github.com/flutter/samples',
    license: 'BSD-3-Clause',
    what_it_does: 'Reference Flutter applications covering navigation and state.',
    stack: ['Dart', 'Flutter'],
    strengths: ['Official patterns', 'Up-to-date APIs', 'Small examples'],
    gaps: ['Samples, not a product', 'No backend'],
    borrow: ['Navigation structure', 'Form validation', 'Test layout'],
  }),
  candidate({
    id: 'riverpod',
    name: 'Riverpod',
    link: 'https://github.com/rrousselGit/riverpod',
    license: 'MIT',
    what_it_does: 'Compile-safe state management and dependency injection for Flutter.',
    stack: ['Dart', 'Flutter'],
    strengths: ['Testable providers', 'Clear async states', 'No BuildContext coupling'],
    gaps: ['Learning curve', 'Code generation step'],
    borrow: ['Provider boundaries', 'Async state model', 'Test overrides'],
  }),
  candidate({
    id: 'supabase-flutter',
    name: 'supabase-flutter',
    link: 'https://github.com/supabase/supabase-flutter',
    license: 'MIT',
    what_it_does: 'Flutter client for Supabase auth, database and storage.',
    stack: ['Dart', 'Flutter', 'PostgreSQL'],
    strengths: ['Session persistence', 'Realtime streams', 'Typed queries'],
    gaps: ['Tied to Supabase', 'Hosted auth decisions'],
    borrow: ['Session refresh', 'Realtime subscription', 'Error mapping'],
  }),
  candidate({
    id: 'immich',
    name: 'Immich',
    link: 'https://github.com/immich-app/immich',
    license: 'AGPL-3.0',
    what_it_does: 'Self-hosted photo and video app with a Flutter client.',
    stack: ['Dart', 'Flutter', 'TypeScript', 'PostgreSQL'],
    strengths: ['Offline-first sync', 'Background upload', 'Large app structure'],
    gaps: ['AGPL obligations', 'Very large codebase'],
    borrow: ['Offline queue design', 'Background task patterns'],
  }),
];

const GENERIC: ResearchCandidate[] = [
  candidate({
    id: 'realworld',
    name: 'RealWorld example apps',
    link: 'https://github.com/gothinkster/realworld',
    license: 'MIT',
    what_it_does: 'The same Medium-style app implemented in many stacks.',
    stack: ['Multiple', 'OpenAPI', 'Playwright'],
    strengths: ['Contract-first spec', 'Cross-stack tests', 'Small readable apps'],
    gaps: ['Demo scope', 'No operations story'],
    borrow: ['OpenAPI-first contract', 'Acceptance test layout', 'Folder layout'],
  }),
  candidate({
    id: 'hoppscotch',
    name: 'Hoppscotch',
    link: 'https://github.com/hoppscotch/hoppscotch',
    license: 'MIT',
    what_it_does: 'API client with collections and request history.',
    stack: ['TypeScript', 'Vue', 'Node.js'],
    strengths: ['Collection format', 'Request history', 'Environment variables'],
    gaps: ['Not a backend service'],
    borrow: ['Collection schema', 'Environment handling', 'Request history'],
  }),
  candidate({
    id: 'appwrite',
    name: 'Appwrite',
    link: 'https://github.com/appwrite/appwrite',
    license: 'BSD-3-Clause',
    what_it_does: 'Backend platform with auth, storage, functions and permissions.',
    stack: ['TypeScript', 'PHP', 'Docker'],
    strengths: ['Permission model', 'Local development stack', 'SDK generation'],
    gaps: ['Large surface', 'Docker weight'],
    borrow: ['Permission model', 'SDK generation', 'Local stack'],
  }),
  candidate({
    id: 'vitest',
    name: 'Vitest',
    link: 'https://github.com/vitest-dev/vitest',
    license: 'MIT',
    what_it_does: 'Fast Vite-native test runner with coverage and mocks.',
    stack: ['TypeScript', 'Vite'],
    strengths: ['Fast feedback', 'Clear assertions', 'Workspace support'],
    gaps: ['Mostly JS ecosystems'],
    borrow: ['Test configuration', 'Coverage thresholds', 'Fixture patterns'],
  }),
];

const CATALOG: Record<string, ResearchCandidate[]> = {
  website: COMMERCE,
  webapp: [...COMMERCE.slice(0, 3), GENERIC[0]!],
  ecommerce: COMMERCE,
  shop: COMMERCE,
  store: COMMERCE,
  api: API,
  backend: API,
  service: API,
  data: DATA,
  analytics: DATA,
  automation: AUTOMATION,
  workflow: AUTOMATION,
  flutter: MOBILE,
  mobile: MOBILE,
  clean_code: [GENERIC[3]!, GENERIC[0]!],
  extend: [GENERIC[0]!, API[0]!],
  generic: GENERIC,
};

export function catalogueFor(spec: ProjectSpec): ResearchCandidate[] {
  const keys = [
    spec.project_type?.toLowerCase(),
    spec.platform?.toLowerCase(),
    spec.type?.toLowerCase(),
  ].filter(Boolean) as string[];

  for (const key of keys) {
    const direct = CATALOG[key];
    if (direct) return direct;
    const fuzzy = Object.keys(CATALOG).find((entry) => key.includes(entry));
    if (fuzzy) return CATALOG[fuzzy]!;
  }

  return GENERIC;
}

/** Builds a search query string that is also shown to the user as evidence. */
export function researchQuery(spec: ProjectSpec): string {
  const features = spec.features.slice(0, 4).join(' ');
  return [spec.platform, spec.project_type, features, spec.goal]
    .filter(Boolean)
    .join(' ')
    .slice(0, 240);
}
