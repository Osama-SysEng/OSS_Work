import type { Env } from '../env';
import type { ModelCallResult, RouteParams } from '../types';
import { loadProvidersConfig } from '../config/providers';
import { QuotaLedger } from '../router/quota-ledger';
import { ModelRouter } from '../router/model-router';
import { createAccountKeyResolver } from '../router/provider-keys';
import { ProviderHealthStore } from '../conductor/health-store';
import { enrichGateways } from './model-catalog';
import { OS_V1_LANES, type OsLane } from './os-v1';

/**
 * Builds a model router scoped to one account: its own quota ledger, its own
 * per-account key vault, and its own failover. This is the single place the live
 * request flow makes a model call on behalf of an account, so every call is
 * charged to that account's quota and uses that account's keys.
 *
 * The router also consults the conductor's provider-health store (global, not
 * per-account): providers ruled out by canaries or vetting are not chosen.
 */
export async function createAccountRouter(
  env: Env,
  accountId: string,
  /**
   * Discover the model list of dynamic gateways (FreeLLMAPI, OmniRoute) before
   * routing. Callers that only need a fixed provider can leave it off.
   */
  discoverGateways = false,
): Promise<ModelRouter> {
  const config = await loadProvidersConfig(env);
  const resolver = createAccountKeyResolver(env, accountId);

  if (discoverGateways) {
    await enrichGateways(env, config, (providerId) => resolver.resolve(providerId));
  }

  const ledger = new QuotaLedger(env, accountId, config);
  const healthStore = new ProviderHealthStore(env.CACHE_KV);
  return new ModelRouter(env, config, ledger, resolver, healthStore);
}

/**
 * Makes one call for an account through OS_V1.
 *
 * OS_V1 is the only provider name the product exposes; a lane decides which
 * chain of real providers may serve the call. Chat uses the fast lane, build and
 * maintenance work the coder lane, and company/research work the reasoning lane.
 */
export async function callForAccount(
  env: Env,
  accountId: string,
  message: string,
  language: 'ar' | 'en' = 'ar',
  lane: OsLane = 'chat',
  onDelta?: (text: string) => void,
): Promise<ModelCallResult> {
  const router = await createAccountRouter(env, accountId, true);
  const laneConfig = OS_V1_LANES[lane];

  const params: RouteParams = {
    tier: laneConfig.tier,
    taskType: lane,
    difficulty: 'small',
    contextTokens: Math.ceil(message.length / 4),
    outputFormat: 'text',
    modality: 'text',
    latencyNeed: 'medium',
    riskTier: 'R2',
    confidentiality: false,
    language,
    estimatedOutputTokens: 400,
    allowedProviders: laneConfig.providers,
    // A greeting should fail fast; build work can afford a longer wait.
    timeoutMs: lane === 'chat' ? 8000 : 15000,
    stream: Boolean(onDelta),
    messages: [
      { role: 'system', content: 'You are OSS Work, a helpful AI assistant and software engineering agent. Respond naturally in the language of the latest user message, in any language you support, unless the user explicitly requests another language. Preserve Unicode and code accurately. Never claim to have executed tools, built projects or deployed software without actual evidence.' },
      { role: 'user', content: message },
    ],
  };
  return router.routeCall(params, onDelta);
}
