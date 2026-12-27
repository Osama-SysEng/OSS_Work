import type { Env } from '../env';
import type { ModelConfig, ProviderConfig, RouterConfig } from '../types';

/**
 * Runtime model discovery for aggregator gateways.
 *
 * A gateway such as FreeLLMAPI or OmniRoute exposes hundreds of upstream models
 * behind one key. Hardcoding that list would be stale within a week, so the list
 * is read from `GET {base_url}/models`, cached in KV for six hours, and mapped to
 * the routing shape. A discovery failure keeps the provider's static list, so a
 * temporary gateway hiccup never removes the provider.
 */

const CACHE_TTL_SECONDS = 60 * 60 * 6;
const MAX_MODELS = 400;
const NON_CHAT = /(embed|whisper|tts|speech|audio|dall-e|image|flux|sdxl|rerank|moderation)/i;

function mapModels(provider: ProviderConfig, ids: string[]): ModelConfig[] {
  const tier = provider.default_tier ?? ['fast'];
  const context = provider.default_context ?? 32768;
  const seen = new Set<string>();
  const models: ModelConfig[] = [];

  for (const raw of ids) {
    const id = raw.trim();
    if (!id || seen.has(id) || NON_CHAT.test(id)) continue;
    seen.add(id);
    models.push({ id, api_model: id, tier, context });
    if (models.length >= MAX_MODELS) break;
  }

  return models;
}

export async function discoverGatewayModels(
  env: Env,
  providerId: string,
  provider: ProviderConfig,
  apiKey: string,
): Promise<ModelConfig[]> {
  const base = provider.base_url.replace(/\/+$/, '');
  if (!base) return provider.models;

  const cacheKey = `catalog:${providerId}`;
  try {
    const cached = await env.CACHE_KV.get(cacheKey, 'json') as { fetched_at?: string; ids?: string[] } | null;
    const fresh = cached?.fetched_at && Date.now() - Date.parse(cached.fetched_at) < CACHE_TTL_SECONDS * 1000;
    if (fresh && cached?.ids?.length) {
      return mapModels(provider, cached.ids);
    }

    const response = await fetch(`${base}/models`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const payload = await response.json() as { data?: Array<{ id?: string }> } | Array<{ id?: string }>;
    const list = Array.isArray(payload) ? payload : payload?.data ?? [];
    const ids = list.map((entry) => String(entry?.id ?? '')).filter(Boolean);
    if (ids.length === 0) throw new Error('empty model list');

    await env.CACHE_KV.put(
      cacheKey,
      JSON.stringify({ fetched_at: new Date().toISOString(), ids: ids.slice(0, MAX_MODELS) }),
      { expirationTtl: CACHE_TTL_SECONDS },
    );

    return mapModels(provider, ids);
  } catch (error) {
    console.error(`[catalog] ${providerId}: model discovery failed, keeping the static list`, error);
    return provider.models;
  }
}

/** Replaces the model list of every dynamic gateway that has a usable key. */
export async function enrichGateways(
  env: Env,
  config: RouterConfig,
  resolveKey: (providerId: string) => Promise<string | undefined>,
): Promise<void> {
  for (const [providerId, provider] of Object.entries(config.providers)) {
    if (!provider.dynamic) continue;
    if (provider.requires_base_url && !provider.base_url) continue;

    const key = await resolveKey(providerId);
    if (!key) continue;

    const models = await discoverGatewayModels(env, providerId, provider, key);
    if (models.length > 0) {
      provider.models = models;
    }
  }
}
