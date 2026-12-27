import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { v4 as uuidv4 } from 'uuid';
import type { Env } from '../env.ts';
import { loadPlatformsConfig, providerKeyLinks } from '../config/platforms';
import { loadProvidersConfig } from '../config/providers';
import { isVaultAvailable } from '../security/vault';
import { OS_V1_ID, OS_V1_LANES, OS_V1_NAME } from '../services/os-v1';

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

// OS_V1: the only model provider name the product exposes.
//
// Under it sit three lanes (chat, work, companies), each with an ordered chain
// of gateways and providers. A lane is served by the first connected provider in
// its chain. The response never includes a key, only where it came from, so the
// UI can show the truth instead of guessing.
connectionRoutes.get('/providers', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const config = await loadProvidersConfig(env);
  const vaultAvailable = isVaultAvailable(env);
  const accountStub = env.ACCOUNT_DO.get(env.ACCOUNT_DO.idFromName(session.accountId));

  interface GatewayStatus {
    gateway: string;
    connected: boolean;
    source: 'account' | 'server' | null;
    key_env: string | null;
    key_url: string | null;
    signup_url: string | null;
    connectable: boolean;
    dynamic: boolean;
    model_count: number;
    base_url: string;
    requires_base_url: boolean;
    ready: boolean;
  }

  const statusFor = async (id: string): Promise<GatewayStatus | null> => {
    const provider = config.providers[id];
    if (!provider) return null;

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
    const ready = provider.requires_base_url ? Boolean(provider.base_url) : true;

    return {
      gateway: id,
      connected: (keyFromAccount || keyFromServer) && ready,
      source: keyFromAccount ? 'account' : keyFromServer ? 'server' : null,
      key_env: provider.key_env ?? null,
      key_url: links.key_url,
      signup_url: links.signup_url,
      connectable: Boolean(provider.key_env) && vaultAvailable,
      dynamic: provider.dynamic === true,
      model_count: provider.models.length,
      base_url: provider.base_url,
      requires_base_url: provider.requires_base_url === true,
      ready,
    };
  };

  const lanes = await Promise.all(
    Object.values(OS_V1_LANES).map(async (lane) => {
      const gateways = (await Promise.all(lane.providers.map(statusFor)))
        .filter((entry): entry is GatewayStatus => entry !== null);
      const serving = gateways.find((entry) => entry.connected) ?? null;

      return {
        id: lane.id,
        tier: lane.tier,
        connected: Boolean(serving),
        serving: serving?.gateway ?? null,
        source: serving?.source ?? null,
        gateways,
      };
    }),
  );

  return c.json({
    vault_available: vaultAvailable,
    providers: [
      {
        id: OS_V1_ID,
        name: OS_V1_NAME,
        connected: lanes.some((lane) => lane.connected),
        lanes,
      },
    ],
  });
});

// Disconnect a provider: the connection record and its vault key are removed
// together, so a removed key can never be used again by the router.
connectionRoutes.delete('/:platform', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const platform = c.req.param('platform');
  const accountStub = env.ACCOUNT_DO.get(env.ACCOUNT_DO.idFromName(session.accountId));
  await accountStub.revokeConnection(session.accountId, platform);

  return c.json({ success: true, platform, disconnected: true });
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
        signup_url: platformConfig.signup_url ?? null,
        method: 'browser_session',
        watch_url: `/api/v1/watch/${profileId}`,
      });
    }

    case 'manual': {
      return c.json({
        instructions: platformConfig.signup_url
          ? `Please sign up at ${platformConfig.signup_url} and provide the credentials manually.`
          : 'Provide the credentials for this self-hosted gateway manually.',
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
    case 'freellmapi':
    case 'omniroute': {
      // Gateways validate by listing their models: it proves the key and the
      // endpoint together, and the same call seeds the model catalog.
      const base = platform === 'freellmapi'
        ? (env.FREELLMAPI_BASE_URL ?? 'http://127.0.0.1:31415/v1')
        : (env.OMNIROUTE_BASE_URL ?? '');
      if (!base) return false;
      try {
        const res = await fetch(`${base.replace(/\/+$/, '')}/models`, {
          headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
        });
        return res.ok;
      } catch {
        return false;
      }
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
