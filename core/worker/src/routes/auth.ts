import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { SignJWT, jwtVerify } from 'jose';
import { v4 as uuidv4 } from 'uuid';
import type { Env } from '../env.ts';
import type { UserSettings } from '../types';

export const authRoutes = new Hono<{ Bindings: Env }>();

const SESSION_TTL = 30 * 24 * 60 * 60; // 30 days

// A deterministic local-only key so `wrangler dev` works without secrets.
// Production always uses the JWT_SECRET binding and fails loudly if it is absent.
const DEV_JWT_SECRET = 'oss-work-local-development-only-key';

function getJWTSecret(env: Env): Uint8Array {
  const secret = env.JWT_SECRET || (env.ENVIRONMENT === 'development' ? DEV_JWT_SECRET : '');
  return new TextEncoder().encode(secret);
}

// Google OAuth - Initiate
authRoutes.get('/auth/google', async (c) => {
  const env = c.env;
  const redirectUri = new URL(c.req.url).origin + '/api/v1/auth/google/callback';
  const state = uuidv4();

  // Store state in KV with short TTL
  await env.CACHE_KV.put(`oauth:state:${state}`, JSON.stringify({ redirectUri }), { expirationTtl: 600 });

  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    access_type: 'offline',
    prompt: 'consent',
    state,
  });

  return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

// Google OAuth - Callback
authRoutes.get('/auth/google/callback', async (c) => {
  const env = c.env;
  const code = c.req.query('code');
  const state = c.req.query('state');
  const error = c.req.query('error');

  if (error) {
    return c.redirect(`/?error=${encodeURIComponent(error)}`);
  }

  if (!code || !state) {
    throw new HTTPException(400, { message: 'Missing code or state' });
  }

  // Verify state
  const stateData = await env.CACHE_KV.get(`oauth:state:${state}`, 'json') as { redirectUri?: string } | null;
  if (!stateData) {
    throw new HTTPException(400, { message: 'Invalid or expired state' });
  }
  await env.CACHE_KV.delete(`oauth:state:${state}`);

  const redirectUri = new URL(c.req.url).origin + '/api/v1/auth/google/callback';

  // Exchange code for tokens
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });

  if (!tokenRes.ok) {
    const errorText = await tokenRes.text();
    throw new HTTPException(400, { message: `Token exchange failed: ${errorText}` });
  }

  const tokens = await tokenRes.json() as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    id_token: string;
  };

  // Verify ID token and get user info
  const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });

  if (!userInfoRes.ok) {
    throw new HTTPException(400, { message: 'Failed to get user info' });
  }

  const userInfo = await userInfoRes.json() as {
    sub: string;
    email: string;
    name: string;
    picture: string;
    locale: string;
  };

  // Create or get account
  const accountId = `acc_${userInfo.sub}`;
  const accountDO = env.ACCOUNT_DO.idFromName(accountId);
  const accountStub = env.ACCOUNT_DO.get(accountDO) as any;

  // Store session
  const sessionToken = await createSessionToken(env, accountId, userInfo);

  // Initialize account if new
  await accountStub.initializeAccount(accountId, userInfo, tokens.refresh_token);

  // Redirect to app with session token
  const appUrl = new URL('/', c.req.url).origin;
  return c.redirect(`${appUrl}?session=${sessionToken}`);
});

// Sign in with Google (for API clients)
authRoutes.post('/auth/google', async (c) => {
  const env = c.env;
  const body = await c.req.json() as { id_token: string };

  if (!body.id_token) {
    throw new HTTPException(400, { message: 'id_token required' });
  }

  // Verify ID token with Google
  const verifyRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${body.id_token}`);
  if (!verifyRes.ok) {
    throw new HTTPException(401, { message: 'Invalid ID token' });
  }

  const tokenInfo = await verifyRes.json() as {
    sub: string;
    email: string;
    name: string;
    picture: string;
    locale: string;
    aud: string;
    exp: number;
  };

  // Verify audience
  if (tokenInfo.aud !== env.GOOGLE_CLIENT_ID) {
    throw new HTTPException(401, { message: 'Token audience mismatch' });
  }

  // Check expiry
  if (tokenInfo.exp * 1000 < Date.now()) {
    throw new HTTPException(401, { message: 'Token expired' });
  }

  const accountId = `acc_${tokenInfo.sub}`;
  const userInfo = {
    sub: tokenInfo.sub,
    email: tokenInfo.email,
    name: tokenInfo.name,
    picture: tokenInfo.picture,
    locale: tokenInfo.locale,
  };

  const accountDO = env.ACCOUNT_DO.idFromName(accountId);
  const accountStub = env.ACCOUNT_DO.get(accountDO) as any;

  const sessionToken = await createSessionToken(env, accountId, userInfo);
  await accountStub.initializeAccount(accountId, userInfo, undefined);

  return c.json({ session_token: sessionToken, account_id: accountId });
});

// Get current session
authRoutes.get('/auth/me', async (c) => {
  const session = await getSessionFromHeader(c);
  if (!session) {
    throw new HTTPException(401, { message: 'No valid session' });
  }

  return c.json({
    account_id: session.accountId,
    email: session.email,
    name: session.name,
    picture: session.picture,
    locale: session.locale,
  });
});

// Sign out
authRoutes.post('/auth/signout', async (c) => {
  const session = await getSessionFromHeader(c);
  if (session) {
    await c.env.CACHE_KV.delete(`session:${session.sessionToken}`);
  }
  return c.json({ success: true });
});

// Development-only session bootstrap. This route is hard-disabled outside
// `ENVIRONMENT === "development"` so production always requires Google OAuth.
authRoutes.post('/auth/dev-session', async (c) => {
  if (c.env.ENVIRONMENT !== 'development') {
    throw new HTTPException(404, { message: 'Not found' });
  }

  const accountId = 'acc_dev_local';
  const userInfo = {
    email: 'dev@localhost',
    name: 'Local Developer',
    picture: '',
    locale: 'ar',
  };

  const accountDO = c.env.ACCOUNT_DO.idFromName(accountId);
  const accountStub = c.env.ACCOUNT_DO.get(accountDO) as any;
  await accountStub.initializeAccount(accountId, userInfo);

  const sessionToken = await createSessionToken(c.env, accountId, userInfo);
  return c.json({ session_token: sessionToken, account_id: accountId });
});

// Get settings
authRoutes.get('/auth/settings', async (c) => {
  const session = await getSessionFromHeader(c);
  if (!session) {
    throw new HTTPException(401, { message: 'No valid session' });
  }

  const accountDO = c.env.ACCOUNT_DO.idFromName(session.accountId);
  const accountStub = c.env.ACCOUNT_DO.get(accountDO) as any;
  const settings = await accountStub.getSettings();

  return c.json(settings || getDefaultSettings(session.accountId));
});

// Update settings
authRoutes.put('/auth/settings', async (c) => {
  const session = await getSessionFromHeader(c);
  if (!session) {
    throw new HTTPException(401, { message: 'No valid session' });
  }

  const updates = await c.req.json() as Partial<UserSettings>;
  const accountDO = c.env.ACCOUNT_DO.idFromName(session.accountId);
  const accountStub = c.env.ACCOUNT_DO.get(accountDO) as any;
  const settings = await accountStub.updateSettings(updates);

  return c.json(settings);
});

async function createSessionToken(env: Env, accountId: string, userInfo: any): Promise<string> {
  const sessionToken = uuidv4();
  const payload = {
    accountId,
    email: userInfo.email,
    name: userInfo.name,
    picture: userInfo.picture,
    locale: userInfo.locale,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL,
  };

  const token = await new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .sign(getJWTSecret(env));

  // Store session mapping
  await env.CACHE_KV.put(`session:${sessionToken}`, JSON.stringify(payload), { expirationTtl: SESSION_TTL });

  return sessionToken;
}

async function getSessionFromHeader(c: any): Promise<any | null> {
  const authHeader = c.req.header('Authorization');
  const sessionToken = c.req.header('X-Session-Token') || c.req.query('session');

  let token = sessionToken;
  if (!token && authHeader?.startsWith('Bearer ')) {
    token = authHeader.slice(7);
  }

  if (!token) return null;

  try {
    // Try as JWT first
    const { payload } = await jwtVerify(token, getJWTSecret(c.env));
    return payload;
  } catch {
    // Try as session token in KV
    const sessionData = await c.env.CACHE_KV.get(`session:${token}`, 'json');
    return sessionData;
  }
}

function getDefaultSettings(accountId: string): UserSettings {
  return {
    account_id: accountId,
    language: 'ar',
    theme: 'dark',
    budget_mode: 'normal',
    private_repos: false,
    notifications: { browser: true, push: true, email: true },
    lease_default_hours: 12,
    max_lease_hours: 72,
    strict_mode: false,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}
