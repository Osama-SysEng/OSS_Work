-- M9: knowledge base.
-- Finished projects are recorded here; P0/P3 retrieval starts recurring task
-- types from proven plans (brief 8.10).

CREATE TABLE IF NOT EXISTS knowledge_entries (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  task_type TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  outcome TEXT NOT NULL CHECK (outcome IN ('success', 'failure')),
  rating INTEGER,
  tags_json TEXT NOT NULL DEFAULT '[]',
  plan_ref TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_knowledge_account ON knowledge_entries (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_knowledge_task_type ON knowledge_entries (task_type);
