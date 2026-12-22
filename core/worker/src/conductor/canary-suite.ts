/**
 * Nightly canary suite.
 *
 * One tiny task per platform, every night (brief 12.x): a minimal chat
 * completion against each configured provider, recorded into the conductor
 * health store. The loop this closes: nightly observation -> fresh health ->
 * the live router refuses or down-ranks based on what it saw.
 *
 * Rules kept honest:
 *   - A provider with no configured key is skipped with the exact reason,
 *     never silently passed.
 *   - Only OpenAI-compatible endpoints are canaried; other URL schemes
 *     (Workers AI, Gemini) are skipped with a reason rather than guessed at.
 *   - Every outcome (pass, HTTP failure, timeout, network error) is recorded;
 *     a canary never throws at the caller.
 */

import type { Env } from '../env';
import { loadProvidersConfig } from '../config/providers';
import { ProviderHealthStore } from './health-store';

export interface CanaryProviderResult {
  provider: string;
  status: 'passed' | 'failed' | 'skipped';
  detail: string;
  latency_ms?: number;
}

/** The tiny task: the smallest possible completion request. */
const CANARY_PROMPT = 'ping';
const CANARY_TIMEOUT_MS = 10_000;

/**
 * Builds the chat URL for an OpenAI-compatible base (same rule the router
 * uses: a version path like /v1 or /api/v1 gets /chat/completions appended).
 * Returns null for bases that are not OpenAI-compatible.
 */
export function canaryChatUrl(base: string): string | null {
  // Non-OpenAI-compatible schemes are skipped, never guessed at ΓÇö same
  // precedence the router's buildUrl applies.
  if (base.includes('/ai/run') || base.includes('generativelanguage')) return null;
  const trimmed = base.replace(/\/+$/, '');
  if (/\/v\d+$/.test(trimmed) || /\/v\d+\//.test(trimmed)) {
    return trimmed.endsWith('/chat/completions') ? trimmed : `${trimmed}/chat/completions`;
  }
  // Bare hosts that already point at the chat route.
  if (trimmed.endsWith('/chat/completions')) return trimmed;
  return null;
}

export async function runCanarySuite(env: Env): Promise<CanaryProviderResult[]> {
  const config = await loadProvidersConfig(env);
  const store = new ProviderHealthStore(env.CACHE_KV);
  const results: CanaryProviderResult[] = [];

  for (const [providerId, provider] of Object.entries(config.providers)) {
    const keyName = provider.key_env;
    const secret = keyName ? (env as unknown as Record<string, unknown>)[keyName] : undefined;
    if (typeof secret !== 'string' || secret.length === 0) {
      results.push({
        provider: providerId,
        status: 'skipped',
        detail: `no key configured (${keyName ?? 'key_env missing'})`,
      });
      continue;
    }

    const model = provider.models?.[0];
    if (!model) {
      results.push({ provider: providerId, status: 'skipped', detail: 'provider exposes no models' });
      continue;
    }

    const url = canaryChatUrl(provider.base_url);
    if (!url) {
      results.push({
        provider: providerId,
        status: 'skipped',
        detail: 'canary covers OpenAI-compatible endpoints only',
      });
      continue;
    }

    const started = Date.now();
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), CANARY_TIMEOUT_MS);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
        body: JSON.stringify({
          model: model.id,
          messages: [{ role: 'user', content: CANARY_PROMPT }],
          max_tokens: 1,
          stream: false,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      const latency = Date.now() - started;

      if (res.ok) {
        await store.recordCanary(providerId, true);
        results.push({ provider: providerId, status: 'passed', detail: `HTTP ${res.status}`, latency_ms: latency });
      } else {
        await store.recordCanary(providerId, false);
        results.push({ provider: providerId, status: 'failed', detail: `HTTP ${res.status}`, latency_ms: latency });
      }
    } catch (error) {
      await store.recordCanary(providerId, false);
      results.push({
        provider: providerId,
        status: 'failed',
        detail: error instanceof Error ? error.message : String(error),
        latency_ms: Date.now() - started,
      });
    }
  }

  return results;
}
