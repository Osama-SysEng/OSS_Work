import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { v4 as uuidv4 } from 'uuid';
import type { Env } from '../env.ts';
import type { Lease, LeaseGrantRequest } from '../types';

export const leaseRoutes = new Hono<{ Bindings: Env }>();

// List leases
leaseRoutes.get('/', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const leases = await env.DB.prepare(`
    SELECT * FROM leases WHERE account_id = ? ORDER BY issued_at DESC
  `).bind(session.accountId).all();

  return c.json({ leases: leases.results });
});

// Grant lease
leaseRoutes.post('/', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const body = await c.req.json() as LeaseGrantRequest;
  const leaseId = uuidv4();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + body.duration_hours * 3600000);

  // Check max lease duration
  const settings = await getSettings(env, session.accountId);
  if (body.duration_hours > settings.max_lease_hours) {
    throw new HTTPException(400, { message: `Lease duration exceeds maximum of ${settings.max_lease_hours} hours` });
  }

  const lease: Lease = {
    id: leaseId,
    account_id: session.accountId,
    connection_id: body.connection_id,
    task_id: body.task_id,
    scope: body.scope,
    issued_at: now.toISOString(),
    expires_at: expiresAt.toISOString(),
    state: 'active',
  };

  await env.DB.prepare(`
    INSERT INTO leases (id, account_id, connection_id, task_id, scope, issued_at, expires_at, state)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    lease.id,
    lease.account_id,
    lease.connection_id,
    lease.task_id,
    JSON.stringify(lease.scope),
    lease.issued_at,
    lease.expires_at,
    lease.state
  ).run();

  // Log in vault_leases
  await env.DB.prepare(`
    INSERT INTO vault_leases (id, connection_id, task_id, scope, issued_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(
    leaseId,
    body.connection_id,
    body.task_id,
    JSON.stringify(body.scope),
    lease.issued_at,
    lease.expires_at
  ).run();

  return c.json({ lease });
});

// Renew lease
leaseRoutes.post('/:leaseId/renew', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const leaseId = c.req.param('leaseId');
  const body = await c.req.json() as { duration_hours: number };

  const lease = await env.DB.prepare(`
    SELECT * FROM leases WHERE id = ? AND account_id = ?
  `).bind(leaseId, session.accountId).first();

  if (!lease) {
    throw new HTTPException(404, { message: 'Lease not found' });
  }

  if (lease.state !== 'active') {
    throw new HTTPException(400, { message: 'Lease is not active' });
  }

  const settings = await getSettings(env, session.accountId);
  if (body.duration_hours > settings.max_lease_hours) {
    throw new HTTPException(400, { message: `Lease duration exceeds maximum of ${settings.max_lease_hours} hours` });
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + body.duration_hours * 3600000);

  await env.DB.prepare(`
    UPDATE leases SET expires_at = ?, state = 'active' WHERE id = ?
  `).bind(expiresAt.toISOString(), leaseId).run();

  await env.DB.prepare(`
    INSERT INTO vault_leases (id, connection_id, task_id, scope, issued_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(
    uuidv4(),
    lease.connection_id,
    lease.task_id,
    lease.scope,
    now.toISOString(),
    expiresAt.toISOString()
  ).run();

  return c.json({ success: true, expires_at: expiresAt.toISOString() });
});

// Revoke lease
leaseRoutes.delete('/:leaseId', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const leaseId = c.req.param('leaseId');

  await env.DB.prepare(`
    UPDATE leases SET state = 'revoked' WHERE id = ? AND account_id = ?
  `).bind(leaseId, session.accountId).run();

  return c.json({ success: true });
});

// Get expiring leases (for notifications)
leaseRoutes.get('/expiring', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const minutes = parseInt(c.req.query('minutes') || '60', 10);
  const cutoff = new Date(Date.now() + minutes * 60000).toISOString();

  const leases = await env.DB.prepare(`
    SELECT * FROM leases
    WHERE account_id = ? AND state = 'active' AND expires_at <= ?
    ORDER BY expires_at ASC
  `).bind(session.accountId, cutoff).all();

  return c.json({ leases: leases.results });
});

async function getSettings(env: Env, accountId: string) {
  const accountDO = env.ACCOUNT_DO.idFromName(accountId);
  const accountStub = env.ACCOUNT_DO.get(accountDO);
  const settings = await accountStub.getSettings();

  return settings || {
    lease_default_hours: 12,
    max_lease_hours: 72,
  };
}

async function getSession(c: any): Promise<any | null> {
  const authHeader = c.req.header('Authorization');
  const sessionToken = c.req.header('X-Session-Token') || c.req.query('session');

  let token = sessionToken;
  if (!token && authHeader?.startsWith('Bearer ')) {
    token = authHeader.slice(7);
  }

  if (!token) return null;

  try {
    const { payload } = await (await import('jose')).jwtVerify(token, new TextEncoder().encode(c.env.JWT_SECRET));
    return payload;
  } catch {
    const sessionData = await c.env.CACHE_KV.get(`session:${token}`, 'json');
    return sessionData;
  }
}
