import type { Env } from '../env.ts';
import type { RouteParams, RankedCandidate, ModelCallResult, RouteExplanation, ModelTier, QuotaEntry, ProviderKeyResolver } from '../types';
import { QuotaLedger } from './quota-ledger';
import { classifyProviderError, ProviderCallError, statusForKind } from './errors';
import { ConfidentialPauseError } from '../modes/modes';
import { ProviderHealthStore } from '../conductor/health-store';
import { loadProvidersConfig } from '../config/providers';
import { loadCapabilitiesConfig } from '../config/capabilities';

interface FilterResult {
  candidates: RankedCandidate[];
  blocked: Array<{ provider: string; model: string; reason: 'quota' | 'cooldown' | 'conductor'; resetAt: string }>;
}

/**
 * A gateway can expose hundreds of models. Routing only needs a short list per
 * provider, so scoring stays bounded no matter how big the catalog is.
 */
const MAX_CANDIDATES_PER_PROVIDER = 6;

interface ModelRegistryEntry {
  id: string;
  provider: string;
  context: number;
  modalities: string[];
  languages: string[];
  json_reliability: number;
  tool_use: boolean;
  quota_unit: 'requests' | 'tokens' | 'neurons';
  license: string;
  data_use: string;
  priors: Record<string, number>;
  probed_at: string;
  fit_scores: Record<string, { success: number; total: number }>;
  health_score: number;
}

export class ModelRouter {
  private env: Env;
  private config: Awaited<ReturnType<typeof loadProvidersConfig>> | null = null;
  private ledger: QuotaLedger;
  private keyResolver?: ProviderKeyResolver;
  private modelRegistry: Map<string, ModelRegistryEntry> = new Map();
  private callHistory: Map<string, { ranked: RankedCandidate[]; chosen: RankedCandidate; reason: string; timestamp: string }> = new Map();
  private healthStore: ProviderHealthStore | null;

  constructor(
    env: Env,
    config: Awaited<ReturnType<typeof loadProvidersConfig>>,
    ledger: QuotaLedger,
    keyResolver?: ProviderKeyResolver,
    /**
     * Conductor provider health (canaries + vetting). When present, the
     * router refuses providers the conductor has ruled out and ranks degraded
     * ones below healthy peers. Optional so existing callers keep working.
     */
    healthStore?: ProviderHealthStore,
  ) {
    this.env = env;
    this.config = config;
    this.ledger = ledger;
    this.keyResolver = keyResolver;
    this.healthStore = healthStore ?? null;
    this.initializeModelRegistry();
  }

  private async initializeModelRegistry(): Promise<void> {
    if (!this.config) return;

    for (const [providerId, provider] of Object.entries(this.config.providers)) {
      for (const model of provider.models) {
        const entry: ModelRegistryEntry = {
          id: model.id,
          provider: providerId,
          context: model.context,
          modalities: model.modalities || ['text'],
          // Models in this fleet are multilingual; a model entry can narrow the
          // list when it is documented to support fewer languages.
          languages: model.languages ?? ['en', 'ar', 'zh', 'ja', 'fr', 'es', 'ko', 'ru', 'tr', 'hi', 'de', 'pt'],
          json_reliability: 0.8, // Default prior
          tool_use: true,
          quota_unit: provider.limits?.neurons_per_day ? 'neurons' : 'tokens',
          license: 'unknown',
          data_use: 'unknown',
          priors: {},
          probed_at: new Date().toISOString(),
          fit_scores: {},
          health_score: 1.0,
        };
        this.modelRegistry.set(model.id, entry);
      }
    }
  }

  async routeCall(params: RouteParams, onDelta?: (text: string) => void): Promise<ModelCallResult> {
    const filtered = await this.filterCandidates(params);
    let candidates = filtered.candidates;
    const blocked = filtered.blocked;

    // Confidential mode (brief 8.5): only a local provider may serve the request.
    // With none configured the job pauses and asks; it never fails over to a
    // hosted tier, so this raises a distinct error rather than a provider fault.
    if (params.confidentiality) {
      const localCandidates = candidates.filter(
        (candidate) => this.config?.providers[candidate.provider]?.local === true,
      );
      if (localCandidates.length === 0) {
        throw new ConfidentialPauseError(
          'no local provider is configured; pause and ask instead of sending a confidential project to a hosted tier',
        );
      }
      candidates = localCandidates;
    }

    if (candidates.length === 0) {
      const quota = blocked.find((entry) => entry.reason === 'quota' || entry.reason === 'cooldown');
      if (quota) {
        throw new ProviderCallError({
          kind: 'quota',
          provider: quota.provider,
          model: quota.model,
          resetAt: quota.resetAt,
        });
      }
      // Honest failure when the conductor ruled every provider out: say so,
      // instead of a generic "no models" that hides the real cause.
      if (this.healthStore && blocked.length > 0 && blocked.every((entry) => entry.reason === 'conductor')) {
        throw new Error(
          `All providers for tier ${params.tier} are ruled out by conductor health: ${blocked.map((entry) => entry.provider).join(', ')}`,
        );
      }
      throw new Error(`No available models for tier ${params.tier} with required constraints`);
    }

    const scored = await this.scoreCandidates(candidates, params);

    const useExploration = params.riskTier !== 'R2' && params.riskTier !== 'R3' && Math.random() < 0.05;
    let ordered = useExploration && scored.length > 1
      ? [scored[1]!, ...scored.filter((_, index) => index !== 1)]
      : scored;

    const makeEntry = (
      chosen: RankedCandidate,
      result: ModelCallResult | null,
      status: QuotaEntry['status'],
      latencyMs = 0,
    ): QuotaEntry => {
      const providerConfig = this.config?.providers[chosen.provider];
      const reset = providerConfig?.reset ?? 'from_headers';
      const limits = providerConfig?.limits;
      return {
        id: crypto.randomUUID(),
        provider: chosen.provider,
        model: chosen.model,
        tier: params.tier,
        window_start: this.ledger.getWindowStart(reset),
        requests_used: 1,
        tokens_in: result?.usage.tokens_in ?? 0,
        tokens_out: result?.usage.tokens_out ?? 0,
        tokens_used: (result?.usage.tokens_in ?? 0) + (result?.usage.tokens_out ?? 0),
        latency_ms: latencyMs,
        limits: { requests: limits?.rpd ?? 0, tokens: limits?.tpd ?? limits?.neurons_per_day ?? 0 },
        resets_at: this.ledger.getNextResetAt(reset),
        health_score: chosen.health,
        status,
      };
    };

    // Auth and request-rejection errors are not transient provider faults:
    // fail fast so a bad key or an invalid request cannot masquerade as an
    // outage or trigger a pointless provider switch.
    let lastError: ProviderCallError | null = null;
    let skippedUnconfigured = 0;
    while (ordered.length > 0) {
      const chosen = ordered[0]!;
      // A provider that declares a key env but has no key at all (neither the
      // account's vault key nor the deployer's secret) is not connected yet.
      // The same holds for session-backed providers without a session key.
      // Skipping them keeps one unconnected provider from turning every chat
      // into an auth failure. A key that exists but is rejected still fails fast.
      const providerConfig = this.config?.providers[chosen.provider];
      const needsCredential = Boolean(providerConfig?.key_env) || providerConfig?.via === 'opencode_session';
      const apiKey = await this.resolveProviderKey(chosen.provider);
      if (!apiKey && needsCredential) {
        skippedUnconfigured += 1;
        ordered = ordered.filter((candidate) => candidate.provider !== chosen.provider);
        continue;
      }
      let streamed = false;
      const emit = onDelta
        ? (text: string) => { streamed = true; onDelta(text); }
        : undefined;
      try {
        const result = await this.callModel(chosen, params, apiKey, emit);
        const callId = crypto.randomUUID();
        this.callHistory.set(callId, {
          ranked: scored,
          chosen,
          reason: this.generateReason(chosen, scored, params),
          timestamp: new Date().toISOString(),
        });
        await this.ledger.recordCall(makeEntry(chosen, result, 'ok', result.usage.latency_ms));
        return result;
      } catch (error) {
        const failure = error instanceof ProviderCallError
          ? error
          : classifyProviderError({ provider: chosen.provider, model: chosen.model, cause: error });
        lastError = failure;

        // Once text has been streamed to the caller, failing over would repeat
        // it; stop here and report the failure instead.
        if (streamed) throw failure;

        if (failure.kind === 'auth' || failure.kind === 'rejected') {
          await this.ledger.recordCall(makeEntry(chosen, null, statusForKind(failure.kind)));
          throw failure;
        }

        await this.ledger.enterCooldown(
          chosen.provider,
          chosen.model,
          failure.kind === 'quota' ? failure.resetAt : undefined,
        );
        // The router drops the whole provider on failure, so the provider-level
        // cooldown must be set too; otherwise the next turn retries a dead
        // gateway and waits for the timeout again.
        await this.ledger.enterCooldown(
          chosen.provider,
          undefined,
          failure.kind === 'quota' ? failure.resetAt : undefined,
        );
        await this.ledger.recordCall(makeEntry(chosen, null, statusForKind(failure.kind)));
        ordered = ordered.filter((candidate) => candidate.provider !== chosen.provider);
      }
    }

    if (!lastError) {
      throw new Error(
        `No provider for tier ${params.tier} is connected: ${skippedUnconfigured} candidate(s) have no API key`,
      );
    }
    throw lastError ?? new Error('No candidate available');
  }

  private async filterCandidates(params: RouteParams): Promise<FilterResult> {
    if (!this.config) throw new Error('Config not loaded');

    const providerIds = this.config.tiers[params.tier] || [];
    const candidates: RankedCandidate[] = [];
    const blocked: FilterResult['blocked'] = [];

    // Capacity is read once per call. Reading it per provider (and again per
    // candidate) turned a gateway with hundreds of models into thousands of KV
    // reads, which is exactly how a greeting ended up waiting minutes.
    const capacity = await this.ledger.getAvailableCapacity(params.tier, params.estimatedOutputTokens);
    const capacityByProvider = new Map<string, typeof capacity>();
    for (const entry of capacity) {
      const list = capacityByProvider.get(entry.provider) ?? [];
      list.push(entry);
      capacityByProvider.set(entry.provider, list);
    }

    for (const providerId of providerIds) {
      // OS_V1 lanes restrict the chain; anything outside the lane is invisible.
      if (params.allowedProviders && !params.allowedProviders.includes(providerId)) continue;

      const provider = this.config.providers[providerId];
      if (!provider) continue;

      // A gateway whose endpoint is not configured is not a candidate, not a
      // failure: there is nothing to call yet.
      if (provider.requires_base_url && !provider.base_url) continue;

      // Check the provider-level cooldown (account-scoped via the ledger).
      const cooldownUntil = await this.ledger.getProviderCooldown(providerId);
      if (cooldownUntil && new Date(cooldownUntil) > new Date()) {
        blocked.push({ provider: providerId, model: 'default', reason: 'cooldown', resetAt: cooldownUntil });
        continue;
      }

      // Conductor health (canaries + vetting): a provider the conductor has
      // ruled out is not chosen even when it still has quota. Unknown providers
      // pass ΓÇö the store removes choices, never invents them.
      if (this.healthStore) {
        const assessment = await this.healthStore.assess(providerId);
        if (!assessment.eligible) {
          blocked.push({
            provider: providerId,
            model: 'default',
            reason: 'conductor',
            resetAt: assessment.record?.updated_at ?? new Date().toISOString(),
          });
          continue;
        }
      }

      // Check quota for every model in this provider (already grouped above).
      const providerEntries = capacityByProvider.get(providerId) ?? [];
      if (providerEntries.length === 0 || providerEntries.every((entry) => entry.inCooldown)) {
        blocked.push({
          provider: providerId,
          model: 'default',
          reason: 'quota',
          resetAt: providerEntries[0]?.resetsAt
            ?? this.ledger.getNextResetAt(provider.reset ?? 'from_headers'),
        });
        continue;
      }

      // Check model constraints and per-model capacity
      let picked = 0;
      for (const model of provider.models) {
        if (!model.tier.includes(params.tier)) continue;

        // Context window check
        if (model.context > 0 && model.context < params.contextTokens) continue;

        // Modality check
        const modelModalities = model.modalities || ['text'];
        if (params.modality !== 'text' && !modelModalities.includes(params.modality)) continue;

        const modelCapacity = providerEntries.find((entry) => entry.model === model.id);
        if (!modelCapacity || modelCapacity.inCooldown) {
          blocked.push({
            provider: providerId,
            model: model.id,
            reason: 'quota',
            resetAt: modelCapacity?.resetsAt
              ?? this.ledger.getNextResetAt(provider.reset ?? 'from_headers'),
          });
          continue;
        }

        candidates.push({
          provider: providerId,
          model: model.id,
          score: 0, // Will be calculated
          fit: 0,
          health: 0,
          capacity: 0,
        });

        // A gateway can expose hundreds of models; routing only needs a short
        // list per provider, so scoring stays bounded.
        picked += 1;
        if (picked >= MAX_CANDIDATES_PER_PROVIDER) break;
      }
    }

    return { candidates, blocked };
  }

  private async scoreCandidates(candidates: RankedCandidate[], params: RouteParams): Promise<RankedCandidate[]> {
    // One capacity read for the whole call, plus one health read per provider.
    // Both used to happen per candidate, which made a gateway with hundreds of
    // models painfully slow.
    const capacityData = await this.ledger.getAvailableCapacity(params.tier, params.estimatedOutputTokens);
    const capacityByModel = new Map<string, number>();
    for (const entry of capacityData) {
      capacityByModel.set(`${entry.provider}:${entry.model}`, entry.remainingTokens);
    }
    const penaltyByProvider = new Map<string, number>();

    const scored = await Promise.all(candidates.map(async (c) => {
      const registryEntry = this.modelRegistry.get(c.model);
      const providerConfig = this.config?.providers[c.provider];

      if (!registryEntry || !providerConfig) {
        return { ...c, score: 0, fit: 0, health: 0, capacity: 0 };
      }

      // Fit: measured success rate for this task type
      const taskTypeKey = `${params.taskType}:${params.difficulty}`;
      const fitData = registryEntry.fit_scores[taskTypeKey] || { success: 0, total: 0 };
      const fit = fitData.total > 20
        ? fitData.success / fitData.total
        : (registryEntry.priors[params.taskType] || 0.5);

      // Health: 1 - recent error rate, discounted by the conductor's observed
      // health when the provider is degraded but still eligible.
      let health = registryEntry.health_score;
      if (this.healthStore) {
        let penalty = penaltyByProvider.get(c.provider);
        if (penalty === undefined) {
          const assessment = await this.healthStore.assess(c.provider);
          penalty = assessment.eligible ? assessment.healthPenalty : 0;
          penaltyByProvider.set(c.provider, penalty);
        }
        if (penalty > 0) health = health * (1 - penalty);
      }

      // Capacity: normalized remaining quota
      const remaining = capacityByModel.get(`${c.provider}:${c.model}`);
      const capacity = remaining === undefined
        ? 0
        : Math.min(1, remaining / Math.max(1, params.estimatedOutputTokens * 2));

      const score = fit * 0.5 + health * 0.3 + capacity * 0.2;

      return { ...c, score, fit, health, capacity };
    }));

    // Sort by score descending
    return scored.sort((a, b) => b.score - a.score);
  }

  private async callModel(
    chosen: RankedCandidate,
    params: RouteParams,
    providedKey?: string,
    onDelta?: (text: string) => void,
  ): Promise<ModelCallResult> {
    const providerConfig = this.config?.providers[chosen.provider];
    if (!providerConfig) throw new Error(`Provider ${chosen.provider} not found`);

    // Prefer the account's own key from its per-account vault so each account
    // spends its own quota; fall back to the deployer's shared secret only when
    // the account has not connected this provider.
    const apiKey = providedKey ?? (await this.resolveProviderKey(chosen.provider));
    if (!apiKey && providerConfig.key_env) {
      throw new ProviderCallError({ kind: 'auth', provider: chosen.provider, model: chosen.model });
    }
    // The routing id is internal; the provider only understands its own id.
    const apiModel = this.apiModelId(chosen.provider, chosen.model);

    const startTime = Date.now();
    let response: unknown;
    let tokensIn = 0;
    let tokensOut = 0;

    try {
      // Build request based on provider
      const requestBody = this.buildRequest(chosen, params, apiModel);
      const url = this.buildUrl(providerConfig, apiModel, apiKey);
      const headers = this.buildHeaders(providerConfig, apiKey);
      const timeoutMs = params.timeoutMs ?? this.config?.router.timeout_ms ?? 30_000;

      // OpenAI-compatible providers can stream tokens; Gemini and Workers AI
      // keep their non-streaming shape. A provider that ignores `stream` still
      // works: the response content-type decides how the body is read.
      const wantsStream = Boolean(onDelta)
        && params.stream !== false
        && !providerConfig.base_url.includes('generativelanguage')
        && !providerConfig.base_url.includes('cloudflare');
      if (wantsStream) {
        requestBody.stream = true;
        if (providerConfig.gateway) requestBody.stream_options = { include_usage: true };
      }

      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!res.ok) {
        const errorText = (await res.text()).slice(0, 2000);
        throw classifyProviderError({
          provider: chosen.provider,
          model: chosen.model,
          status: res.status,
          body: errorText,
        });
      }

      const contentType = res.headers.get('content-type') ?? '';
      if (wantsStream && contentType.includes('text/event-stream') && res.body) {
        const streamed = await this.readStream(res.body, onDelta!);
        if (!streamed.text.trim()) throw new Error('Empty streamed response');
        response = streamed.text;
        tokensIn = streamed.usage?.prompt_tokens || this.estimateTokens(JSON.stringify(requestBody));
        tokensOut = streamed.usage?.completion_tokens || this.estimateTokens(streamed.text);
      } else {
        const data = await res.json() as any;
        response = this.parseResponse(providerConfig, data);
        tokensIn = data.usage?.prompt_tokens || this.estimateTokens(JSON.stringify(requestBody));
        tokensOut = data.usage?.completion_tokens || this.estimateTokens(JSON.stringify(response));
      }
    } catch (error) {
      // Update health score. Cooldown/ledger recording belongs to routeCall,
      // which owns the failover decision and needs the classified error.
      const registryEntry = this.modelRegistry.get(chosen.model);
      if (registryEntry) {
        registryEntry.health_score = Math.max(0.1, registryEntry.health_score * 0.9);
      }
      throw error;
    }

    const latencyMs = Date.now() - startTime;

    // Update fit score on success
    const registryEntry = this.modelRegistry.get(chosen.model);
    if (registryEntry) {
      const taskTypeKey = `${params.taskType}:${params.difficulty}`;
      const fitData = registryEntry.fit_scores[taskTypeKey] || { success: 0, total: 0 };
      fitData.success += 1;
      fitData.total += 1;
      registryEntry.fit_scores[taskTypeKey] = fitData;
      registryEntry.health_score = Math.min(1.0, registryEntry.health_score * 1.01);
    }

    return {
      provider: chosen.provider,
      model: chosen.model,
      response,
      usage: { tokens_in: tokensIn, tokens_out: tokensOut, latency_ms: latencyMs },
    };
  }

  /** Reads an OpenAI-style SSE stream, forwarding text deltas as they arrive. */
  private async readStream(
    body: ReadableStream<Uint8Array>,
    onDelta: (text: string) => void,
  ): Promise<{ text: string; usage: { prompt_tokens?: number; completion_tokens?: number } | null }> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let text = '';
    let usage: { prompt_tokens?: number; completion_tokens?: number } | null = null;

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) return;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === '[DONE]') return;

      let parsed: any;
      try {
        parsed = JSON.parse(payload);
      } catch {
        return;
      }
      if (parsed?.error) throw new Error(String(parsed.error?.message ?? 'stream error'));
      if (parsed?.usage) usage = parsed.usage;

      const delta = parsed?.choices?.[0]?.delta?.content ?? parsed?.choices?.[0]?.message?.content;
      if (typeof delta === 'string' && delta.length > 0) {
        text += delta;
        onDelta(delta);
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        handleLine(buffer.slice(0, index));
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf('\n');
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) handleLine(buffer);

    return { text, usage };
  }

  private getApiKey(keyEnv?: string): string | undefined {
    if (!keyEnv) return undefined;
    return this.env[keyEnv as keyof Env] as string | undefined;
  }

  /** The account's own key first, then the deployer's shared secret. */
  private async resolveProviderKey(providerId: string): Promise<string | undefined> {
    const providerConfig = this.config?.providers[providerId];
    if (!providerConfig) return undefined;
    let apiKey = this.keyResolver ? await this.keyResolver.resolve(providerId) : undefined;
    if (!apiKey) apiKey = this.getApiKey(providerConfig.key_env);
    return apiKey;
  }

  /** The provider's real API model id, falling back to the routing id. */
  private apiModelId(providerId: string, modelId: string): string {
    const model = this.config?.providers[providerId]?.models.find((entry) => entry.id === modelId);
    return model?.api_model ?? modelId;
  }

  /** Replaces ${ENV_VAR} placeholders in a URL with values from env. */
  private resolvePlaceholders(url: string): string {
    return url.replace(/\$\{([A-Z0-9_]+)\}/g, (_match, name: string) => {
      const value = this.env[name as keyof Env];
      return typeof value === 'string' ? value : '';
    });
  }

  private buildUrl(provider: any, apiModel: string, apiKey?: string): string {
    const base = this.resolvePlaceholders(provider.base_url);

    // Cloudflare Workers AI: .../ai/run/<model>
    if (base.includes('/ai/run')) {
      return `${base}/${apiModel}`;
    }
    // Google Gemini: the key goes on the URL, so prefer the account's key.
    if (base.includes('generativelanguage')) {
      const key = apiKey ?? this.env.GEMINI_API_KEY;
      return `${base}/models/${apiModel}:generateContent?key=${key}`;
    }
    // OpenAI-compatible endpoints (groq, nvidia nim, openrouter, freellmapi,
    // and any future gateway). Their base ends in a version path such as /v1 or
    // /api/v1; the chat route is /chat/completions appended to it.
    if (/\/v\d+$/.test(base) || /\/v\d+\//.test(base)) {
      const trimmed = base.replace(/\/+$/, '');
      return trimmed.endsWith('/chat/completions') ? trimmed : `${trimmed}/chat/completions`;
    }
    return base;
  }

  private buildHeaders(provider: any, apiKey?: string): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };

    if (apiKey) {
      if (provider.base_url.includes('cloudflare')) {
        headers['Authorization'] = `Bearer ${apiKey}`;
      } else if (provider.base_url.includes('nvidia')) {
        headers['Authorization'] = `Bearer ${apiKey}`;
      } else if (provider.base_url.includes('openrouter')) {
        headers['Authorization'] = `Bearer ${apiKey}`;
        headers['HTTP-Referer'] = 'https://oss-work.dev';
        headers['X-Title'] = 'OSS Work';
      } else {
        headers['Authorization'] = `Bearer ${apiKey}`;
      }
    }

    return headers;
  }

  private buildRequest(chosen: RankedCandidate, params: RouteParams, apiModel: string): any {
    const providerConfig = this.config?.providers[chosen.provider];

    // When the caller supplies conversation turns, send them verbatim; otherwise
    // build a minimal task prompt from the task type.
    const conversation =
      params.messages && params.messages.length > 0
        ? params.messages
        : [{ role: 'user' as const, content: `Task: ${params.taskType}, Difficulty: ${params.difficulty}` }];
    const messages = [{ role: 'system' as const, content: this.getSystemPrompt(params) }, ...conversation];

    const baseRequest: any = {
      model: apiModel,
      messages,
      temperature: params.outputFormat === 'json' ? 0.2 : 0.4,
      max_tokens: params.estimatedOutputTokens,
    };

    if (params.outputFormat === 'json') {
      baseRequest.response_format = { type: 'json_object' };
    }

    // Provider-specific adjustments
    if (providerConfig?.base_url.includes('generativelanguage')) {
      return {
        contents: [{ role: 'user', parts: [{ text: messages.map(m => m.content).join('\n') }] }],
        generationConfig: { temperature: baseRequest.temperature, maxOutputTokens: baseRequest.max_tokens },
      };
    }

    return baseRequest;
  }

  private parseResponse(provider: any, data: any): unknown {
    if (provider.base_url.includes('generativelanguage')) {
      return data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    }
    if (provider.base_url.includes('cloudflare')) {
      return data.result?.response || '';
    }
    return data.choices?.[0]?.message?.content || '';
  }

  private getSystemPrompt(params: RouteParams): string {
    const base = `You are an expert ${params.taskType} agent in an automated software factory.`;
    const lang = 'Reply in the same language as the latest user message, including languages other than English and Arabic, unless asked otherwise. Preserve Unicode, right-to-left text, and code accurately.';
    const format = params.outputFormat === 'json' ? 'Output valid JSON only.' : '';
    return `${base} ${lang} ${format}`.trim();
  }

  private estimateTokens(text: string): number {
    return Math.ceil(text.length / 4);
  }

  private generateReason(chosen: RankedCandidate, all: RankedCandidate[], params: RouteParams): string {
    const reasons = [];
    reasons.push(`Provider: ${chosen.provider}, Model: ${chosen.model}`);
    reasons.push(`Fit: ${(chosen.fit * 100).toFixed(0)}%`);
    reasons.push(`Health: ${(chosen.health * 100).toFixed(0)}%`);
    reasons.push(`Capacity: ${(chosen.capacity * 100).toFixed(0)}%`);
    reasons.push(`Score: ${(chosen.score * 100).toFixed(0)}%`);
    if (all.length > 1) {
      const runnerUp = all[1];
      if (runnerUp) {
        reasons.push(`Runner-up: ${runnerUp.provider}/${runnerUp.model} (${(runnerUp.score * 100).toFixed(0)}%)`);
      }
    }
    return reasons.join('; ');
  }

  async explainCall(callId: string): Promise<RouteExplanation | null> {
    const record = this.callHistory.get(callId);
    if (!record) return null;

    return {
      rankedCandidates: record.ranked,
      chosen: record.chosen,
      reason: record.reason,
    };
  }

  async handleFailure(callId: string, error: Error, params: RouteParams): Promise<ModelCallResult | null> {
    const record = this.callHistory.get(callId);
    if (!record) return null;

    // Try next ranked candidate from different vendor
    const currentProvider = record.chosen.provider;
    const alternatives = record.ranked.filter(c => c.provider !== currentProvider);

    if (alternatives.length === 0) return null;

    const nextChosen = alternatives[0]!;
    return this.callModel(nextChosen, params);
  }
}
