import type { Env } from '../env.ts';
import type { QuotaEntry, ProviderCapacity, TierStatus, QuotaStatus, ModelTier } from '../types';
import { loadProvidersConfig } from '../config/providers';

const LEDGER_KEY = 'quota:ledger';
const COOLDOWN_KEY = 'quota:cooldown';

export class QuotaLedger {
  private env: Env;
  private accountId: string;
  private config: import('../types').RouterConfig | null = null;

  /**
   * The ledger is per account. Every KV counter and D1 row is scoped by
   * accountId, so one account exhausting a provider never blocks another and
   * each account's usage is audited against its own keys and limits.
   */
  constructor(env: Env, accountId: string, config?: import('../types').RouterConfig) {
    this.env = env;
    this.accountId = accountId;
    if (config) this.config = config;
  }

  /** Per-account usage key: quota:ledger:{account}:{provider}:{model}:{window}. */
  private ledgerKey(provider: string, model: string, windowStart: string): string {
    return `${LEDGER_KEY}:${this.accountId}:${provider}:${model}:${windowStart}`;
  }

  /** Per-account cooldown key so one account's cooldown never blocks another. */
  private cooldownKey(provider: string, model: string): string {
    return `${COOLDOWN_KEY}:${this.accountId}:${provider}:${model}`;
  }

  private async getConfig(): Promise<import('../types').RouterConfig> {
    if (!this.config) {
      this.config = await loadProvidersConfig(this.env);
    }
    return this.config;
  }

  async recordCall(entry: QuotaEntry): Promise<void> {
    const config = await this.getConfig();
    const providerConfig = config.providers[entry.provider];
    const reset = providerConfig?.reset ?? 'from_headers';
    // Keep KV keys and D1 rows on the same window. Accept date-only entries
    // from older callers and normalize them to the provider's actual window.
    const windowStart = entry.window_start.length === 10
      ? this.getCurrentWindowStart(reset)
      : entry.window_start;
    const stored: QuotaEntry = { ...entry, window_start: windowStart };
    const tokensUsed = stored.tokens_in + stored.tokens_out;
    const key = this.ledgerKey(stored.provider, stored.model, windowStart);
    const existing = await this.env.CACHE_KV.get(key, 'json') as QuotaEntry | null;

    if (existing) {
      existing.requests_used += stored.requests_used;
      existing.tokens_in += stored.tokens_in;
      existing.tokens_out += stored.tokens_out;
      existing.tokens_used = existing.tokens_in + existing.tokens_out;
      existing.health_score = stored.health_score;
      existing.status = stored.status;
      await this.env.CACHE_KV.put(key, JSON.stringify(existing), { expirationTtl: 86400 * 2 });
    } else {
      await this.env.CACHE_KV.put(key, JSON.stringify({ ...stored, tokens_used: tokensUsed }), { expirationTtl: 86400 * 2 });
    }

    // Also store in D1 for persistence, scoped to this account. account_id is
    // bound last so existing callers and tests keep their column positions.
    await this.env.DB.prepare(`
      INSERT INTO llm_calls (id, provider, model, tier, tokens_in, tokens_out, latency_ms, status, created_at, account_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      stored.id,
      stored.provider,
      stored.model,
      stored.tier,
      stored.tokens_in,
      stored.tokens_out,
      stored.latency_ms,
      stored.status,
      windowStart,
      this.accountId
    ).run();
  }

  async getAvailableCapacity(tier: ModelTier, estimatedTokens: number): Promise<ProviderCapacity[]> {
    const config = await this.getConfig();
    const providerIds = config.tiers[tier] || [];
    const results: ProviderCapacity[] = [];

    for (const providerId of providerIds) {
      const provider = config.providers[providerId];
      if (!provider) continue;

      const models = provider.models.filter(m => m.tier.includes(tier));
      if (models.length === 0) continue;

      // Account/project usage is shared by every model in the provider, so it is
      // summed once here. Doing it inside the per-model loop made a gateway with
      // N models cost N*N KV reads (hundreds of models froze the worker).
      const aggregate = provider.limits?.per === 'account' || provider.limits?.per === 'project';
      let sharedUsage: { requests_used: number; tokens_used: number } | undefined;
      if (aggregate) {
        const windowStart = this.getCurrentWindowStart(provider.reset ?? 'from_headers');
        let requestsUsed = 0;
        let tokensUsed = 0;
        for (const model of provider.models) {
          const key = this.ledgerKey(providerId, model.id, windowStart);
          const usage = await this.env.CACHE_KV.get(key, 'json') as QuotaEntry | null;
          requestsUsed += usage?.requests_used ?? 0;
          tokensUsed += usage?.tokens_used ?? 0;
        }
        sharedUsage = { requests_used: requestsUsed, tokens_used: tokensUsed };
      }

      for (const model of models) {
        const capacity = await this.getProviderModelCapacity(providerId, model.id, estimatedTokens, sharedUsage);
        if (capacity) {
          results.push(capacity);
        }
      }
    }

    // Sort by remaining capacity (descending)
    return results.sort((a, b) => b.remainingTokens - a.remainingTokens);
  }

  private async getUsageFor(
    providerId: string,
    modelId: string,
    windowStart: string
  ): Promise<{ requests_used: number; tokens_used: number }> {
    const config = await this.getConfig();
    const provider = config.providers[providerId];
    if (!provider) return { requests_used: 0, tokens_used: 0 };

    const aggregate = provider.limits?.per === 'account' || provider.limits?.per === 'project';
    if (!aggregate) {
      const key = this.ledgerKey(providerId, modelId, windowStart);
      const usage = await this.env.CACHE_KV.get(key, 'json') as QuotaEntry | null;
      return { requests_used: usage?.requests_used ?? 0, tokens_used: usage?.tokens_used ?? 0 };
    }

    // Account/project limits are shared by every model in the provider.
    // Sum the per-model ledger keys so one model cannot exhaust an account
    // quota independently of its siblings.
    let requestsUsed = 0;
    let tokensUsed = 0;
    for (const model of provider.models) {
      const key = this.ledgerKey(providerId, model.id, windowStart);
      const usage = await this.env.CACHE_KV.get(key, 'json') as QuotaEntry | null;
      requestsUsed += usage?.requests_used ?? 0;
      tokensUsed += usage?.tokens_used ?? 0;
    }
    return { requests_used: requestsUsed, tokens_used: tokensUsed };
  }

  private async getProviderModelCapacity(
    providerId: string,
    modelId: string,
    estimatedTokens: number,
    sharedUsage?: { requests_used: number; tokens_used: number }
  ): Promise<ProviderCapacity | null> {
    const config = await this.getConfig();
    const provider = config.providers[providerId];
    if (!provider) return null;

    const model = provider.models.find(m => m.id === modelId);
    if (!model) return null;

    // Check cooldown
    const cooldownKey = this.cooldownKey(providerId, modelId);
    const cooldownUntil = await this.env.CACHE_KV.get(cooldownKey);
    if (cooldownUntil && new Date(cooldownUntil) > new Date()) {
      return {
        provider: providerId,
        model: modelId,
        remainingRequests: 0,
        remainingTokens: 0,
        resetsAt: cooldownUntil,
        inCooldown: true,
      };
    }

    // Get current usage from KV
    const resetMode = provider.reset ?? 'from_headers';
    const windowStart = this.getCurrentWindowStart(resetMode);
    const usage = sharedUsage ?? await this.getUsageFor(providerId, modelId, windowStart);

    let remainingRequests = 0;
    let remainingTokens = 0;
    const resetsAt = this.getNextReset(resetMode);

    const limits = provider.limits;
    if (!limits) {
      // No declared limits means the provider is treated as best-effort.
      // We still return a bounded estimate so routing can rank it.
      remainingRequests = 100;
      remainingTokens = 400_000;
    } else if (limits.neurons_per_day) {
      const neuronsUsed = usage.tokens_used; // Using tokens as neurons for Cloudflare
      remainingTokens = Math.max(0, limits.neurons_per_day - neuronsUsed);
      remainingRequests = remainingTokens;
    } else if (limits.per === 'model') {
      const rpd = limits.rpd || 0;
      const tpd = limits.tpd || 0;

      remainingRequests = Math.max(0, rpd - usage.requests_used);
      remainingTokens = Math.max(0, tpd - usage.tokens_used);
    } else if (limits.per === 'account' || limits.per === 'project') {
      const rpd = limits.rpd || 0;
      const tpd = limits.tpd || 0;

      remainingRequests = Math.max(0, rpd - usage.requests_used);
      remainingTokens = tpd > 0
        ? Math.max(0, tpd - usage.tokens_used)
        : remainingRequests * 4000;
    }

    // Apply safety margin
    const safetyMargin = config.router.safety_margin;
    const minRequestsNeeded = Math.ceil(estimatedTokens / 4000) + 1; // Rough estimate
    const minTokensNeeded = Math.ceil(estimatedTokens * (1 + safetyMargin));

    if (remainingRequests < minRequestsNeeded || remainingTokens < minTokensNeeded) {
      return null; // Not enough capacity
    }

    return {
      provider: providerId,
      model: modelId,
      remainingRequests,
      remainingTokens,
      resetsAt,
      inCooldown: false,
    };
  }

  async enterCooldown(provider: string, model?: string, untilIso?: string): Promise<void> {
    const config = await this.getConfig();
    const providerConfig = config.providers[provider];
    if (!providerConfig) return;

    const cooldownSeconds = config.router.cooldown_seconds[0] ?? 60; // Start with first cooldown
    const cooldownUntil = untilIso
      ? new Date(untilIso).toISOString()
      : new Date(Date.now() + cooldownSeconds * 1000).toISOString();

    const key = this.cooldownKey(provider, model || 'default');
    await this.env.CACHE_KV.put(key, cooldownUntil, { expirationTtl: cooldownSeconds + 60 });
  }

  /**
   * Account-scoped provider-level cooldown. The router's fast path checks this
   * before iterating models; scoping it per account keeps one account's
   * cooldown from blocking another.
   */
  async getProviderCooldown(provider: string): Promise<string | null> {
    return this.env.CACHE_KV.get(this.cooldownKey(provider, 'default'));
  }

  async getStatus(): Promise<QuotaStatus> {
    const config = await this.getConfig();
    const tiers: Record<ModelTier, TierStatus> = {} as Record<ModelTier, TierStatus>;
    let totalUsedToday = 0;

    for (const tier of ['fast', 'reasoning', 'coder', 'vision', 'consultants', 'embeddings', 'speech'] as ModelTier[]) {
      const providers = await this.getAvailableCapacity(tier, 1000);
      const exhausted = providers.length === 0;
      const earliestReset = providers.length > 0
        ? providers.reduce((earliest, p) => (p.resetsAt < earliest ? p.resetsAt : earliest), providers[0]!.resetsAt)
        : new Date(Date.now() + 86400000).toISOString();

      tiers[tier] = {
        providers,
        exhausted,
        earliestReset,
      };

      totalUsedToday += providers.reduce((sum, p) => sum + (p.remainingRequests > 0 ? 1 : 0), 0);
    }

    return {
      tiers,
      totalUsedToday,
      limits: {},
    };
  }

  async rolloverWindows(): Promise<void> {
    // This runs nightly at 00:05 UTC via cron trigger
    // Clean up old ledger entries (older than 2 days)
    const cutoff = new Date(Date.now() - 2 * 86400000).toISOString();

    // In a real implementation, we'd iterate through KV keys and delete old ones
    // For now, we rely on TTL expiration

    console.log('[QuotaLedger] Window rollover completed');
  }

  getWindowStart(reset: string): string {
    return this.getCurrentWindowStart(reset);
  }

  getNextResetAt(reset: string): string {
    return this.getNextReset(reset);
  }

  private getCurrentWindowStart(reset: string): string {
    const now = new Date();

    if (reset === 'from_headers') {
      // Use current hour as window
      return new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), 0, 0).toISOString();
    }

    if (reset === '00:00 UTC') {
      return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0)).toISOString();
    }

    if (reset.startsWith('midnight ')) {
      // Parse timezone - simplified to UTC for now
      return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0)).toISOString();
    }

    // Default to current hour
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), 0, 0).toISOString();
  }

  private getNextReset(reset: string): string {
    const now = new Date();

    if (reset === 'from_headers') {
      return new Date(now.getTime() + 3600000).toISOString(); // Next hour
    }

    if (reset === '00:00 UTC') {
      const tomorrow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0));
      return tomorrow.toISOString();
    }

    if (reset.startsWith('midnight ')) {
      const tomorrow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0));
      return tomorrow.toISOString();
    }

    return new Date(now.getTime() + 3600000).toISOString();
  }
}
