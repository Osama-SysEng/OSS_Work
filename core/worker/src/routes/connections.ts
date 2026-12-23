import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { v4 as uuidv4 } from 'uuid';
import type { Env } from '../env.ts';
import { loadPlatformsConfig, providerKeyLinks } from '../config/platforms';
import { loadProvidersConfig } from '../config/providers';
import { isVaultAvailable } from '../security/vault';

export const connectionRoutes = new Hono<{ Bindings: Env }>();

// List connections
connectionRoutes.get('/', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const accountDO = env.ACCOUNT_DO.idFromName(session.accountId);
  const accountStub = env.ACCOUNT_DO.get(accountDO);
  const connections = await accountStub.getConnections(session.accountId);

  return c.json({ connections });
});

// List model providers the router can use, with connection state.
//
// A provider is "connected" when the account stored its own key in the vault or
// the deployer set the matching secret. The response never includes a key, only
// where it came from, so the UI can show the truth instead of guessing.
connectionRoutes.get('/providers', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const config = await loadProvidersConfig(env);
  const vaultAvailable = isVaultAvailable(env);
  const accountStub = env.ACCOUNT_DO.get(env.ACCOUNT_DO.idFromName(session.accountId));

  const providers = await Promise.all(
    Object.entries(config.providers).map(async ([id, provider]) => {
      const envKey = provider.key_env
        ? (env as unknown as Record<string, unknown>)[provider.key_env]
        : undefined;
      const keyFromServer = typeof envKey === 'string' && envKey.length > 0;

      let keyFromAccount = false;
      if (vaultAvailable) {
        try {
          keyFromAccount = Boolean(await accountStub.getProviderKey(session.accountId, id));
        } catch {
          keyFromAccount = false;
        }
      }

      const links = await providerKeyLinks(id);

      return {
        id,
        connected: keyFromAccount || keyFromServer,
        source: keyFromAccount ? 'account' : keyFromServer ? 'server' : null,
        key_env: provider.key_env ?? null,
        key_url: links.key_url,
        signup_url: links.signup_url,
        base_url: provider.base_url,
        gateway: provider.gateway === true,
        notes: provider.notes ?? null,
        // Only a provider that takes an API key can be connected from the UI.
        connectable: Boolean(provider.key_env) && vaultAvailable,
        tiers: [...new Set(provider.models.flatMap((model) => model.tier))],
        models: provider.models.map((model) => ({
          id: model.id,
          api_model: model.api_model ?? model.id,
          tier: model.tier,
          context: model.context,
        })),
      };
    }),
  );

  return c.json({ vault_available: vaultAvailable, providers });
});

// Start connection (OAuth, key paste, or browser session)
connectionRoutes.post('/:platform/start', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const platform = c.req.param('platform');
  const platformsConfig = await loadPlatformsConfig();
  const platformConfig = platformsConfig.platforms[platform];

  if (!platformConfig) {
    throw new HTTPException(404, { message: 'Platform not found' });
  }

  if (platformConfig.needs_card) {
    throw new HTTPException(400, { message: 'Platform requires payment card' });
  }

  const accountDO = env.ACCOUNT_DO.idFromName(session.accountId);
  const accountStub = env.ACCOUNT_DO.get(accountDO);

  switch (platformConfig.auth_method) {
    case 'oauth_pkce': {
      const state = uuidv4();
      const redirectUri = new URL(c.req.url).origin + `/api/v1/connections/${platform}/callback`;

      await env.CACHE_KV.put(`oauth:conn:${state}`, JSON.stringify({ platform, accountId: session.accountId }), { expirationTtl: 600 });

      const params = new URLSearchParams({
        client_id: env[`${platform.toUpperCase()}_CLIENT_ID` as keyof Env] as string || '',
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: platformConfig.scopes?.join(' ') || '',
        state,
        access_type: 'offline',
        prompt: 'consent',
      });

      return c.json({ url: `https://${platform}.com/oauth/authorize?${params.toString()}`, method: 'oauth' });
    }

    case 'api_key': {
      return c.json({
        form: {
          fields: ['api_key'],
          key_url: platformConfig.key_url,
        },
        method: 'api_key'
      });
    }

    case 'browser_session': {
      // Create browser profile for this platform
      const profileId = uuidv4();
      await env.CACHE_KV.put(`browser:profile:${profileId}`, JSON.stringify({
        platform,
        accountId: session.accountId,
        status: 'pending_signin',
        createdAt: new Date().toISOString(),
      }), { expirationTtl: 3600 });

      // In real implementation, this would trigger the local agent to open browser
      return c.json({
        profile_id: profileId,
        signup_url: platformConfig.signup_url,
        method: 'browser_session',
        watch_url: `/api/v1/watch/${profileId}`,
      });
    }

    case 'manual': {
      return c.json({
        instructions: `Please sign up at ${platformConfig.signup_url} and provide the credentials manually.`,
        method: 'manual',
      });
    }

    default:
      throw new HTTPException(400, { message: 'Unknown auth method' });
  }
});

// Complete connection (OAuth callback or key paste)
connectionRoutes.post('/:platform/complete', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const platform = c.req.param('platform');
  const body = await c.req.json() as { code?: string; api_key?: string; profile_id?: string };
  const platformsConfig = await loadPlatformsConfig();
  const platformConfig = platformsConfig.platforms[platform];

  if (!platformConfig) {
    throw new HTTPException(404, { message: 'Platform not found' });
  }

  const accountDO = env.ACCOUNT_DO.idFromName(session.accountId);
  const accountStub = env.ACCOUNT_DO.get(accountDO);

  if (platformConfig.auth_method === 'oauth_pkce' && body.code) {
    const redirectUri = new URL(c.req.url).origin + `/api/v1/connections/${platform}/callback`;

    const tokenRes = await fetch(`https://${platform}.com/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: body.code,
        client_id: env[`${platform.toUpperCase()}_CLIENT_ID` as keyof Env] as string || '',
        client_secret: env[`${platform.toUpperCase()}_CLIENT_SECRET` as keyof Env] as string || '',
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    if (!tokenRes.ok) {
      throw new HTTPException(400, { message: 'Token exchange failed' });
    }

    const tokens = await tokenRes.json();
    await accountStub.createConnection(session.accountId, platform, 'oauth_pkce', tokens);

    return c.json({ success: true, platform });
  }

  if (platformConfig.auth_method === 'api_key' && body.api_key) {
    // Validate key with a test call
    const valid = await validateApiKey(platform, body.api_key, env);
    if (!valid) {
      throw new HTTPException(400, { message: 'Invalid API key' });
    }

    // The key is stored encrypted per account. Without the vault key it cannot
    // be saved, and we say so instead of recording a connection that cannot be
    // used or dropping the key silently.
    if (!isVaultAvailable(env)) {
      throw new HTTPException(503, {
        message: 'The key vault is not configured. Set the VAULT_KEY secret to store provider keys.',
      });
    }

    await accountStub.createConnection(session.accountId, platform, 'api_key', { api_key: body.api_key });
    return c.json({ success: true, platform });
  }

  if (platformConfig.auth_method === 'browser_session' && body.profile_id) {
    // Check if sign-in completed
    const profileData = await env.CACHE_KV.get(`browser:profile:${body.profile_id}`, 'json') as any;
    if (profileData?.status === 'signed_in') {
      await accountStub.createConnection(session.accountId, platform, 'browser_session', { profile_id: body.profile_id });
      return c.json({ success: true, platform });
    }

    return c.json({ success: false, status: profileData?.status || 'pending' });
  }

  throw new HTTPException(400, { message: 'Invalid completion data' });
});

// Revoke connection
connectionRoutes.delete('/:platform', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const platform = c.req.param('platform');
  const accountDO = env.ACCOUNT_DO.idFromName(session.accountId);
  const accountStub = env.ACCOUNT_DO.get(accountDO);

  await accountStub.revokeConnection(session.accountId, platform);

  return c.json({ success: true, platform });
});

// Get connection plan for a project
connectionRoutes.get('/plan/:projectId', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const projectId = c.req.param('projectId');

  // In real implementation, get from Project DO
  const projectDO = env.PROJECT_DO.idFromName(projectId);
  const projectStub = env.PROJECT_DO.get(projectDO);
  const plan = await projectStub.getConnectionPlan();

  return c.json({ plan });
});

async function validateApiKey(platform: string, apiKey: string, env: Env): Promise<boolean> {
  // Platform-specific validation
  switch (platform) {
    case 'groq':
      try {
        const res = await fetch('https://api.groq.com/openai/v1/models', {
          headers: { Authorization: `Bearer ${apiKey}` },
        });
        return res.ok;
      } catch {
        return false;
      }
    case 'nim':
      try {
        const res = await fetch('https://integrate.api.nvidia.com/v1/models', {
          headers: { Authorization: `Bearer ${apiKey}` },
        });
        return res.ok;
      } catch {
        return false;
      }
    case 'openrouter':
      try {
        const res = await fetch('https://openrouter.ai/api/v1/models', {
          headers: { Authorization: `Bearer ${apiKey}` },
        });
        return res.ok;
      } catch {
        return false;
      }
    case 'gemini':
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
        return res.ok;
      } catch {
        return false;
      }
    case 'cloudflare':
      try {
        const res = await fetch('https://api.cloudflare.com/client/v4/accounts', {
          headers: { Authorization: `Bearer ${apiKey}` },
        });
        return res.ok;
      } catch {
        return false;
      }
    case 'sensenova': {
      // SenseNova's compatible-mode endpoint does not reliably expose /models,
      // so the key is probed with a one-token chat completion. Only a rejected
      // key (401/403) or a provider outage counts as invalid; a model or quota
      // complaint still proves the key itself was accepted.
      const config = await loadProvidersConfig(env);
      const probeModel = config.providers.sensenova?.models[0]?.api_model ?? 'sensenova-6.9-flash';
      const base = (env.SENSENOVA_BASE_URL ?? 'https://api.sensenova.cn/compatible-mode/v1').replace(/\/+$/, '');
      try {
        const res = await fetch(`${base}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model: probeModel,
            messages: [{ role: 'user', content: 'ping' }],
            max_tokens: 1,
          }),
        });
        return res.status !== 401 && res.status !== 403 && res.status < 500;
      } catch {
        return false;
      }
    }
    case 'deepseek':
      try {
        const res = await fetch('https://api.deepseek.com/v1/models', {
          headers: { Authorization: `Bearer ${apiKey}` },
        });
        return res.ok;
      } catch {
        return false;
      }
    case 'moonshot':
      try {
        const res = await fetch('https://api.moonshot.cn/v1/models', {
          headers: { Authorization: `Bearer ${apiKey}` },
        });
        return res.ok;
      } catch {
        return false;
      }
    default:
      return false;
  }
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
