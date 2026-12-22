import type { Env } from '../env';
import type { ModelCallResult, RouteParams } from '../types';
import { loadProvidersConfig } from '../config/providers';
import { QuotaLedger } from '../router/quota-ledger';
import { ModelRouter } from '../router/model-router';
import { createAccountKeyResolver } from '../router/provider-keys';
import { ProviderHealthStore } from '../conductor/health-store';

/**
 * Builds a model router scoped to one account: its own quota ledger, its own
 * per-account key vault, and its own failover. This is the single place the live
 * request flow makes a model call on behalf of an account, so every call is
 * charged to that account's quota and uses that account's keys.
 *
 * The router also consults the conductor's provider-health store (global, not
 * per-account): providers ruled out by canaries or vetting are not chosen.
 */
export async function createAccountRouter(env: Env, accountId: string): Promise<ModelRouter> {
  const config = await loadProvidersConfig(env);
  const ledger = new QuotaLedger(env, accountId, config);
  const resolver = createAccountKeyResolver(env, accountId);
  const healthStore = new ProviderHealthStore(env.CACHE_KV);
  return new ModelRouter(env, config, ledger, resolver, healthStore);
}

/** Makes one chat-style call for an account on the fast tier. */
export async function callForAccount(
  env: Env,
  accountId: string,
  message: string,
  language: 'ar' | 'en' = 'ar',
): Promise<ModelCallResult> {
  const router = await createAccountRouter(env, accountId);
  const params: RouteParams = {
    tier: 'fast',
    taskType: 'chat',
    difficulty: 'small',
    contextTokens: Math.ceil(message.length / 4),
    outputFormat: 'text',
    modality: 'text',
    latencyNeed: 'medium',
    riskTier: 'R2',
    confidentiality: false,
    language,
    estimatedOutputTokens: 400,
    messages: [
      { role: 'system', content: 'You are OSS Work, a helpful AI assistant and software engineering agent. Respond naturally in the language of the latest user message, in any language you support, unless the user explicitly requests another language. Preserve Unicode and code accurately. Never claim to have executed tools, built projects or deployed software without actual evidence.' },
      { role: 'user', content: message },
    ],
  };
  return router.routeCall(params);
}
