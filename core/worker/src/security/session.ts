import { jwtVerify } from 'jose';
import type { Env } from '../env';

/** Development fallback used only by wrangler's explicitly configured dev env. */
export const DEV_JWT_SECRET = 'oss-work-local-development-only-key';

export interface AuthSession {
  accountId: string;
  email?: string;
  name?: string;
  picture?: string;
  locale?: string;
  sid?: string;
  [key: string]: unknown;
}

function jwtSecret(env: Env): Uint8Array {
  const secret = env.JWT_SECRET || (env.ENVIRONMENT === 'development' ? DEV_JWT_SECRET : '');
  return new TextEncoder().encode(secret);
}

function validSession(value: unknown): value is AuthSession {
  return Boolean(
    value &&
      typeof value === 'object' &&
      typeof (value as Record<string, unknown>).accountId === 'string' &&
      /^[A-Za-z0-9_-]{1,128}$/.test((value as Record<string, unknown>).accountId as string),
  );
}

/**
 * Resolve the request session in one place. JWT sessions are also checked in
 * KV by their session id so signout/revocation takes effect immediately.
 * Opaque KV tokens remain supported for old local sessions.
 */
export async function getSessionFromRequest(c: any): Promise<AuthSession | null> {
  const authHeader = c.req.header('Authorization');
  const presented = c.req.header('X-Session-Token') || c.req.query('session');
  const token = presented || (authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : '');
  if (!token || token.length > 4096) return null;

  try {
    const { payload } = await jwtVerify(token, jwtSecret(c.env), { algorithms: ['HS256'] });
    if (!validSession(payload)) return null;

    if (typeof payload.sid === 'string' && payload.sid.length > 0) {
      const stored = await c.env.CACHE_KV.get(`session:${payload.sid}`, 'json');
      if (!validSession(stored) || stored.accountId !== payload.accountId) return null;
    }
    return payload;
  } catch {
    const stored = await c.env.CACHE_KV.get(`session:${token}`, 'json');
    return validSession(stored) ? stored : null;
  }
}

export function getSessionSigningKey(env: Env): Uint8Array {
  return jwtSecret(env);
}
