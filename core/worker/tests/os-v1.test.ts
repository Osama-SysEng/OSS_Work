import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { invalidateCache, loadProvidersConfig } from '../src/config/providers';
import { enrichGateways } from '../src/services/model-catalog';
import { OS_V1_LANES, laneForTask } from '../src/services/os-v1';
import { QuotaLedger } from '../src/router/quota-ledger';
import { ModelRouter } from '../src/router/model-router';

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

function gatewayReply(text: string) {
  const fetchMock = vi.fn(async () => new Response(
    JSON.stringify({ choices: [{ message: { content: text } }], usage: { prompt_tokens: 3, completion_tokens: 4 } }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  ));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  store.clear();
  invalidateCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('OS_V1 lanes', () => {
  it('maps a task to its lane', () => {
    expect(laneForTask('chat')).toBe('chat');
    expect(laneForTask('build_new')).toBe('work');
    expect(laneForTask('company')).toBe('company');
  });

  it('starts every lane with the two gateways', () => {
    for (const lane of Object.values(OS_V1_LANES)) {
      expect([...lane.providers.slice(0, 2)].sort()).toEqual(['freellmapi', 'omniroute']);
    }
  });
});

describe('gateway model discovery', () => {
  it('replaces the static list with the gateway catalog and caches it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({
        data: [
          { id: 'openai/gpt-4o' },
          { id: 'anthropic/claude-3-5-sonnet' },
          { id: 'text-embedding-3-small' },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )));

    const env = makeEnv({ OMNIROUTE_BASE_URL: 'https://route.example/v1' });
    const config = await loadProvidersConfig(env);

    await enrichGateways(env, config, async (id) => (id === 'omniroute' ? 'route-key' : undefined));

    expect(config.providers.omniroute.models.map((model) => model.api_model))
      .toEqual(['openai/gpt-4o', 'anthropic/claude-3-5-sonnet']);
    expect(store.has('catalog:omniroute')).toBe(true);
  });

  it('keeps the static list when the gateway is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 503 })));

    const env = makeEnv();
    const config = await loadProvidersConfig(env);
    const before = config.providers.freellmapi.models.map((model) => model.id);

    await enrichGateways(env, config, async () => 'free-key');

    expect(config.providers.freellmapi.models.map((model) => model.id)).toEqual(before);
  });

  it('does not call a gateway that has no key', async () => {
    const fetchMock = gatewayReply('should not be called');
    const env = makeEnv({ OMNIROUTE_BASE_URL: 'https://route.example/v1' });
    const config = await loadProvidersConfig(env);

    await enrichGateways(env, config, async () => undefined);

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('lane routing', () => {  it('only calls providers inside the allowed chain', async () => {
    const fetchMock = gatewayReply('ok');
    const env = makeEnv({ DEEPSEEK_API_KEY: 'ds-key', GROQ_API_KEY: 'groq-key' });
    const config = await loadProvidersConfig(env);
    const router = new ModelRouter(env, config, new QuotaLedger(env, 'acc_lane', config));

    const result = await router.routeCall({
      tier: 'coder',
      taskType: 'work',
      difficulty: 'small',
      contextTokens: 5,
      outputFormat: 'text',
      modality: 'text',
      latencyNeed: 'medium',
      riskTier: 'R2',
      confidentiality: false,
      language: 'ar',
      estimatedOutputTokens: 100,
      allowedProviders: ['deepseek'],
      messages: [{ role: 'user', content: 'ابنِ صفحة' }],
    });

    expect(result.provider).toBe('deepseek');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toBe('https://api.deepseek.com/v1/chat/completions');
  });
});

describe('token streaming', () => {
  it('forwards provider deltas and returns the full text', async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"مرح"}}]}\n\n'));
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"باً"}}]}\n\n'));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
    const fetchMock = vi.fn(async () => new Response(body, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    const env = makeEnv({ DEEPSEEK_API_KEY: 'ds-key' });
    const config = await loadProvidersConfig(env);
    const router = new ModelRouter(env, config, new QuotaLedger(env, 'acc_stream', config));

    const deltas: string[] = [];
    const result = await router.routeCall({
      tier: 'coder',
      taskType: 'chat',
      difficulty: 'small',
      contextTokens: 5,
      outputFormat: 'text',
      modality: 'text',
      latencyNeed: 'medium',
      riskTier: 'R2',
      confidentiality: false,
      language: 'ar',
      estimatedOutputTokens: 100,
      allowedProviders: ['deepseek'],
      stream: true,
      messages: [{ role: 'user', content: 'مرحبا' }],
    }, (text) => deltas.push(text));

    expect(deltas).toEqual(['مرح', 'باً']);
    expect(result.response).toBe('مرحباً');

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).stream).toBe(true);
  });
});
