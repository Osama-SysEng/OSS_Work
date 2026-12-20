-- Security and query hardening.
-- Authorization is enforced in the Worker, while these indexes keep the
-- account/project ownership checks bounded as the database grows.

CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions(account_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_projects_account ON projects(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_specs_project ON specs(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_artifacts_project ON artifacts(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_evidence_project ON evidence_bundles(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_connections_account ON connections(account_id, platform);
CREATE INDEX IF NOT EXISTS idx_leases_account_state ON leases(account_id, state, expires_at);
CREATE INDEX IF NOT EXISTS idx_approvals_project ON approvals(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at DESC);
