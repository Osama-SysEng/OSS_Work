import { HTTPException } from 'hono/http-exception';
import type { Env } from '../env';
import { getSessionFromRequest } from './session';

/** Protect global platform adaptation and maintenance operations. */
export async function assertAdminRequest(c: any): Promise<void> {
  if (c.env.ENVIRONMENT === 'development') {
    if (!(await getSessionFromRequest(c))) {
      throw new HTTPException(401, { message: 'Authentication required' });
    }
    return;
  }

  const expected = c.env.BACKUP_TRIGGER_TOKEN;
  if (!expected) throw new HTTPException(404, { message: 'Not found' });
  const presented = c.req.header('X-Admin-Token');
  if (!presented || presented !== expected) {
    throw new HTTPException(401, { message: 'Admin trigger token required' });
  }
}

export type AdminEnv = Env;
