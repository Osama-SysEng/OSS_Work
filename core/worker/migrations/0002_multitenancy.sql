-- Multi-tenant quota and call logging.
--
-- The quota ledger and the LLM call log were global (one shared counter for
-- every account). That is correct for a single deployer with one set of keys,
-- but not for a factory that serves many accounts, each bringing its own
-- provider keys and consuming its own limits. This migration scopes the call
-- log per account so usage, audit and capacity are isolated.
--
-- SQLite cannot ALTER a PRIMARY KEY, and llm_calls is keyed by the unique call
-- id, so account_id is added as a filtered column with an index. The live
-- quota counters live in KV and are scoped by the ledger at runtime.

ALTER TABLE llm_calls ADD COLUMN account_id TEXT;

CREATE INDEX IF NOT EXISTS idx_llm_calls_account ON llm_calls(account_id);
CREATE INDEX IF NOT EXISTS idx_llm_calls_account_created ON llm_calls(account_id, created_at);
