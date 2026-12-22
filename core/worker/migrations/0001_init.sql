-- OSS Work initial D1 schema

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  token_hash TEXT,
  lang TEXT DEFAULT 'ar',
  theme TEXT DEFAULT 'dark',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  title TEXT,
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  attachments TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  session_id TEXT,
  type TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'intake',
  spec_version INTEGER DEFAULT 1,
  confidential INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS specs (
  project_id TEXT PRIMARY KEY,
  spec_json TEXT NOT NULL,
  version INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS stages (
  project_id TEXT NOT NULL,
  stage TEXT NOT NULL,
  state TEXT,
  started_at TEXT,
  ended_at TEXT,
  tag TEXT,
  PRIMARY KEY (project_id, stage)
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  team TEXT,
  owner_state TEXT,
  loops INTEGER DEFAULT 0,
  vendor_ids TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS envelopes (
  id TEXT PRIMARY KEY,
  task_id TEXT,
  role TEXT,
  status TEXT,
  json TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS events (
  job_id TEXT NOT NULL,
  event_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  json TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (job_id, event_id)
);

CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  state TEXT,
  payload TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  decided_at TEXT
);

CREATE TABLE IF NOT EXISTS artifacts (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  kind TEXT,
  url TEXT,
  sha256 TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS llm_calls (
  id TEXT PRIMARY KEY,
  provider TEXT,
  model TEXT,
  tier TEXT,
  tokens_in INTEGER,
  tokens_out INTEGER,
  latency_ms INTEGER,
  status TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS provider_quota (
  provider TEXT,
  model TEXT,
  window_start TEXT,
  used INTEGER,
  limits TEXT,
  resets_at TEXT,
  cooldown_until TEXT,
  health REAL,
  PRIMARY KEY (provider, model, window_start)
);

CREATE TABLE IF NOT EXISTS tools_registry (
  tool TEXT PRIMARY KEY,
  class TEXT,
  status TEXT,
  checked_at TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS knowledge (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  kind TEXT,
  text TEXT,
  embedding TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS eval_runs (
  id TEXT PRIMARY KEY,
  golden_id TEXT,
  prompt_version TEXT,
  chain_version TEXT,
  score REAL,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY,
  account_id TEXT,
  platform TEXT,
  method TEXT,
  scopes TEXT,
  status TEXT,
  expires_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  last_used_at TEXT
);

CREATE TABLE IF NOT EXISTS connection_plans (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  required INTEGER DEFAULT 0,
  reason TEXT,
  needs_card INTEGER DEFAULT 0,
  status TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS project_plans (
  project_id TEXT PRIMARY KEY,
  plan_json TEXT NOT NULL,
  eta_hours REAL,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS vault_leases (
  id TEXT PRIMARY KEY,
  connection_id TEXT,
  task_id TEXT,
  scope TEXT,
  issued_at TEXT,
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS leases (
  id TEXT PRIMARY KEY,
  account_id TEXT,
  connection_id TEXT,
  task_id TEXT,
  scope TEXT,
  issued_at TEXT,
  expires_at TEXT,
  state TEXT
);

CREATE TABLE IF NOT EXISTS platform_registry (
  platform TEXT PRIMARY KEY,
  auth_method TEXT,
  needs_card INTEGER,
  free_tier TEXT,
  automation_allowed INTEGER,
  checked_at TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  rating INTEGER,
  note TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS adaptation_proposals (
  id TEXT PRIMARY KEY,
  class TEXT,
  slot_id TEXT,
  change TEXT,
  golden_before REAL,
  golden_after REAL,
  state TEXT,
  rollback_ref TEXT,
  evidence TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS releases (
  version TEXT PRIMARY KEY,
  channel TEXT,
  applied_at TEXT
);

CREATE TABLE IF NOT EXISTS capability_slots (
  id TEXT PRIMARY KEY,
  input_schema TEXT,
  output_schema TEXT,
  acceptance TEXT
);

CREATE TABLE IF NOT EXISTS provider_bindings (
  slot_id TEXT,
  platform TEXT,
  path TEXT,
  automation TEXT,
  rank INTEGER,
  PRIMARY KEY (slot_id, platform)
);

CREATE TABLE IF NOT EXISTS adapters (
  platform TEXT PRIMARY KEY,
  skill TEXT,
  active_version INTEGER
);

CREATE TABLE IF NOT EXISTS adapter_versions (
  adapter_id TEXT,
  version INTEGER,
  locators TEXT,
  score REAL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (adapter_id, version)
);

CREATE TABLE IF NOT EXISTS platform_health (
  platform TEXT PRIMARY KEY,
  status TEXT,
  quality_score REAL,
  balance REAL,
  checked_at TEXT
);

CREATE TABLE IF NOT EXISTS canary_runs (
  platform TEXT,
  slot TEXT,
  passed INTEGER,
  structure_hash TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS vetting_reports (
  platform TEXT PRIMARY KEY,
  score INTEGER,
  hard_fails TEXT,
  report TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS handoffs (
  id TEXT PRIMARY KEY,
  task_id TEXT,
  platform TEXT,
  kind TEXT,
  state TEXT
);

CREATE TABLE IF NOT EXISTS candidates (
  id TEXT PRIMARY KEY,
  slot TEXT,
  platform TEXT,
  report TEXT,
  state TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS model_registry (
  model_id TEXT PRIMARY KEY,
  provider TEXT,
  context INTEGER,
  modalities TEXT,
  languages TEXT,
  data_use TEXT,
  priors TEXT,
  probed_at TEXT
);

CREATE TABLE IF NOT EXISTS skills (
  id TEXT PRIMARY KEY,
  kind TEXT,
  card TEXT,
  state TEXT,
  risk_tier TEXT,
  manifest TEXT
);

CREATE TABLE IF NOT EXISTS gate_verdicts (
  id TEXT PRIMARY KEY,
  subject TEXT,
  risk_tier TEXT,
  score INTEGER,
  hard_fails TEXT,
  evidence TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS suites (
  slot_id TEXT,
  version INTEGER,
  tasks TEXT,
  held_out TEXT,
  PRIMARY KEY (slot_id, version)
);

CREATE TABLE IF NOT EXISTS evaluations (
  id TEXT PRIMARY KEY,
  suite_id TEXT,
  incumbent TEXT,
  challenger TEXT,
  day INTEGER,
  composite REAL,
  judge TEXT,
  report TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS rankings (
  slot_id TEXT,
  version INTEGER,
  order_json TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (slot_id, version)
);

CREATE TABLE IF NOT EXISTS change_records (
  id TEXT PRIMARY KEY,
  class TEXT,
  slot_id TEXT,
  before_state TEXT,
  after_state TEXT,
  evidence TEXT,
  status TEXT,
  watch_until TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS lkg (
  slot_id TEXT PRIMARY KEY,
  ranking_version INTEGER,
  adapter_versions TEXT,
  set_at TEXT
);

CREATE TABLE IF NOT EXISTS quarantine (
  change_id TEXT PRIMARY KEY,
  until TEXT,
  reason TEXT
);

CREATE TABLE IF NOT EXISTS autonomy (
  slot_id TEXT PRIMARY KEY,
  level TEXT,
  since TEXT,
  last_drill TEXT
);

CREATE TABLE IF NOT EXISTS github_runs (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  job TEXT,
  minutes REAL,
  status TEXT
);

CREATE TABLE IF NOT EXISTS worker_budget (
  day TEXT PRIMARY KEY,
  requests INTEGER,
  cpu_ms REAL
);

CREATE TABLE IF NOT EXISTS evidence_bundles (
  project_id TEXT,
  stage TEXT,
  bundle TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (project_id, stage)
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  account_id TEXT,
  type TEXT,
  title TEXT,
  body TEXT,
  data TEXT,
  read INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
