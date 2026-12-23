import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import type { RouteParams } from '../src/types';
import { loadProvidersConfig } from '../src/config/providers';
import { providerKeyLinks } from '../src/config/platforms';
import { QuotaLedger } from '../src/router/quota-ledger';
import { ModelRouter } from '../src/router/model-router';

/**
 * Provider wiring tests.
 *
 * These prove the contract between routing ids and provider ids, and that a
 * provider is only called when it is actually connected. They do not prove a
 * live model answered: every HTTP call here is stubbed.
 */

const store = new Map<string, string>();

function makeEnv(overrides: Partial<Record<string, unknown>> = {}): Env {
  const db = { bind: vi.fn(), run: vi.fn(async () => ({ success: true })) };
  db.bind.mockReturnValue(db);
  return {
    CACHE_KV: {
      get: async (key: string) => store.get(key) ?? null,
      put: async (key: string, value: string) => { store.set(key, value); },
      delete: async (key: string) => { store.delete(key); },
    },
    DB: { prepare: () => db },
    ...overrides,
  } as unknown as Env;
}

const chatParams: RouteParams = {
  tier: 'fast',
  taskType: 'chat',
  difficulty: 'small',
  contextTokens: 10,
  outputFormat: 'text',
  modality: 'text',
  latencyNeed: 'medium',
  riskTier: 'R2',
  confidentiality: false,
  language: 'ar',
  estimatedOutputTokens: 400,
  messages: [{ role: 'user', content: 'مرحبا، كيف حالك؟' }],
};

async function makeRouter(env: Env): Promise<ModelRouter> {
  const config = await loadProvidersConfig(env);
  return new ModelRouter(env, config, new QuotaLedger(env, 'acc_test', config));
}

function stubReply(text: string) {
  const fetchMock = vi.fn(async () => new Response(
    JSON.stringify({ choices: [{ message: { content: text } }], usage: { prompt_tokens: 5, completion_tokens: 6 } }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  ));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  store.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('provider registry', () => {
  it('only lists providers that exist in a tier chain', async () => {
    const config = await loadProvidersConfig(makeEnv());
    for (const [tier, providers] of Object.entries(config.tiers)) {
      for (const provider of providers) {
        expect(config.providers[provider], `${tier} references unknown provider ${provider}`).toBeDefined();
      }
    }
  });

  it('keeps routing ids unique per provider and api ids non-empty', async () => {
    const config = await loadProvidersConfig(makeEnv());
    for (const [providerId, provider] of Object.entries(config.providers)) {
      const ids = provider.models.map((model) => model.id);
      expect(new Set(ids).size, `duplicate model id in ${providerId}`).toBe(ids.length);
      for (const model of provider.models) {
        expect(model.api_model?.trim(), `${providerId}/${model.id} has an empty api_model`).not.toBe('');
      }
    }
  });

  it('wires SenseNova and the other OpenAI-compatible providers', async () => {
    const config = await loadProvidersConfig(makeEnv());
    expect(config.providers.sensenova?.base_url).toBe('https://api.sensenova.cn/compatible-mode/v1');
    expect(config.providers.sensenova?.key_env).toBe('SENSENOVA_API_KEY');
    expect(config.providers.sensenova?.models.map((model) => model.api_model)).toContain('sensenova-6.9-flash');
    expect(config.providers.deepseek?.models.map((model) => model.api_model)).toContain('deepseek-chat');
    expect(config.providers.moonshot?.models.map((model) => model.api_model)).toContain('moonshot-v1-128k');
    for (const provider of ['sensenova', 'deepseek', 'moonshot']) {
      expect(config.tiers.fast, `${provider} should be routable on the fast tier`).toContain(provider);
    }
  });

  it('links each key provider to its key creation page', async () => {
    const expected: Record<string, string> = {
      groq: 'https://console.groq.com/keys',
      nim: 'https://build.nvidia.com/explore/discover',
      cloudflare: 'https://dash.cloudflare.com/profile/api-tokens',
      openrouter_free: 'https://openrouter.ai/keys',
      gemini_flash: 'https://aistudio.google.com/apikey',
      sensenova: 'https://platform.sensenova.cn',
      deepseek: 'https://platform.deepseek.com/api_keys',
      moonshot: 'https://platform.moonshot.cn/console/api-keys',
    };
    for (const [provider, url] of Object.entries(expected)) {
      const links = await providerKeyLinks(provider);
      expect(links.key_url, `${provider} key page`).toBe(url);
      expect(links.signup_url, `${provider} signup page`).toBeTruthy();
    }
    // Session-backed providers have no key page; the UI must not show a dead link.
    expect(await providerKeyLinks('opencode_zen')).toEqual({ key_url: null, signup_url: null });
  });
});

describe('routing to a connected provider', () => {
  it('sends the SenseNova api model id, not the routing id', async () => {
    const fetchMock = stubReply('مرحباً! كيف أساعدك؟');
    const router = await makeRouter(makeEnv({ SENSENOVA_API_KEY: 'sn-test-key' }));

    const result = await router.routeCall(chatParams);

    expect(result.provider).toBe('sensenova');
    expect(result.response).toBe('مرحباً! كيف أساعدك؟');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.sensenova.cn/compatible-mode/v1/chat/completions');
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe('sensenova-6.9-flash');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sn-test-key');
  });

  it('maps Cloudflare routing ids onto the Workers AI path', async () => {
    const fetchMock = stubReply('hello');
    const router = await makeRouter(makeEnv({ CF_API_TOKEN: 'cf-test-token', CF_ACCOUNT_ID: 'acct_123' }));

    await router.routeCall({ ...chatParams, tier: 'coder', language: 'en' });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.cloudflare.com/client/v4/accounts/acct_123/ai/run/@cf/meta/llama-3.1-8b-instruct');
    expect(JSON.parse(String(init.body)).model).toBe('@cf/meta/llama-3.1-8b-instruct');
  });

  it('puts the account key on the Gemini URL', async () => {
    const fetchMock = stubReply('hello');
    const router = await makeRouter(makeEnv({ GEMINI_API_KEY: 'gem-test-key' }));

    await router.routeCall({ ...chatParams, language: 'en' });

    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=gem-test-key');
  });
});

describe('unconnected providers', () => {
  it('skips providers without a key instead of failing the request', async () => {
    const fetchMock = stubReply('أهلاً بك');
    const router = await makeRouter(makeEnv({ DEEPSEEK_API_KEY: 'ds-test-key' }));

    const result = await router.routeCall(chatParams);

    expect(result.provider).toBe('deepseek');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.deepseek.com/v1/chat/completions');
    expect(JSON.parse(String(init.body)).model).toBe('deepseek-chat');
  });

  it('reports honestly when no provider is connected', async () => {
    const fetchMock = stubReply('should not be called');
    const router = await makeRouter(makeEnv());

    await expect(router.routeCall(chatParams)).rejects.toThrow(/is connected/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
