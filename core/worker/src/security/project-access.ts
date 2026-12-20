import { HTTPException } from 'hono/http-exception';
import type { Env } from '../env';

/** Require an authenticated account to own a project before reading its DO. */
export async function assertProjectOwner(env: Env, projectId: string, accountId: string): Promise<void> {
  const row = await env.DB.prepare('SELECT id FROM projects WHERE id = ? AND account_id = ?')
    .bind(projectId, accountId)
    .first();
  if (!row) throw new HTTPException(404, { message: 'Project not found' });
}
