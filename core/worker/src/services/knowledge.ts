/**
 * M9: knowledge base.
 *
 * Finished projects ΓÇö their task type, outcome, rating and the plan that worked
 * ΓÇö are written here. At the start of new work (P0 intake, P3 planning) the
 * conductor retrieves similar past entries so recurring task types start from
 * proven plans instead of from zero (brief 8.10).
 *
 * The store is an interface so tests can use an in-memory implementation; the
 * production one is D1-backed.
 */

export interface KnowledgeEntry {
  id: string;
  account_id: string;
  project_id: string;
  task_type: string;
  /** Short human-readable summary of what was built or what failed. */
  summary: string;
  outcome: 'success' | 'failure';
  /** User rating 1..5, null when unrated. */
  rating: number | null;
  tags: string[];
  /** Pointer to the frozen plan/spec that produced this outcome, if kept. */
  plan_ref: string | null;
  created_at: string;
}

export interface KnowledgeStore {
  insert(entry: KnowledgeEntry): Promise<void>;
  /** All entries, newest first. Retrieval ranking happens above the store. */
  listForAccount(accountId: string): Promise<KnowledgeEntry[]>;
}

/** D1-backed store. Table: knowledge_entries (migration 0003). */
export function d1KnowledgeStore(db: D1Database): KnowledgeStore {
  return {
    async insert(entry) {
      await db
        .prepare(
          `INSERT INTO knowledge_entries (id, account_id, project_id, task_type, summary, outcome, rating, tags_json, plan_ref, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
        )
        .bind(
          entry.id,
          entry.account_id,
          entry.project_id,
          entry.task_type,
          entry.summary,
          entry.outcome,
          entry.rating,
          JSON.stringify(entry.tags),
          entry.plan_ref,
          entry.created_at,
        )
        .run();
    },
    async listForAccount(accountId) {
      const { results } = await db
        .prepare('SELECT * FROM knowledge_entries WHERE account_id = ? ORDER BY created_at DESC LIMIT 200')
        .bind(accountId)
        .all<Record<string, unknown>>();
      return results.map(rowToEntry);
    },
  };
}

function rowToEntry(row: Record<string, unknown>): KnowledgeEntry {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(String(row.tags_json ?? '[]'));
    if (Array.isArray(parsed)) tags = parsed.map(String);
  } catch {
    tags = [];
  }
  return {
    id: String(row.id),
    account_id: String(row.account_id),
    project_id: String(row.project_id),
    task_type: String(row.task_type),
    summary: String(row.summary),
    outcome: row.outcome === 'failure' ? 'failure' : 'success',
    rating: row.rating === null || row.rating === undefined ? null : Number(row.rating),
    tags,
    plan_ref: row.plan_ref ? String(row.plan_ref) : null,
    created_at: String(row.created_at),
  };
}

/**
 * Ranks knowledge entries for a new task. Deterministic scoring so behaviour
 * is testable and explainable:
 *
 *   +3 same task type
 *   +1 per overlapping tag (up to 3)
 *   +2 successful outcome (failures rank lower but stay visible)
 *   +rating/5 up to +1
 *
 * Ties break by newest first.
 */
export function retrieveSimilar(
  entries: KnowledgeEntry[],
  query: { taskType: string; tags?: string[] },
  limit = 5,
): KnowledgeEntry[] {
  const queryTags = new Set(query.tags ?? []);
  const scored = entries.map((entry) => {
    let score = 0;
    if (entry.task_type === query.taskType) score += 3;
    const overlap = entry.tags.filter((tag) => queryTags.has(tag)).length;
    score += Math.min(overlap, 3);
    if (entry.outcome === 'success') score += 2;
    if (entry.rating !== null) score += Math.min(entry.rating / 5, 1);
    return { entry, score };
  });
  scored.sort((a, b) => b.score - a.score || (a.entry.created_at < b.entry.created_at ? 1 : -1));
  return scored.slice(0, limit).map((s) => s.entry);
}
