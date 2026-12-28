import * as yaml from 'yaml';
import type { Env } from '../env.ts';
import type { RouterConfig } from '../types';

let cachedConfig: RouterConfig | null = null;

export async function loadProvidersConfig(env: Env): Promise<RouterConfig> {
  if (cachedConfig) {
    return cachedConfig;
  }

  // In production, this would load from KV or a config file in the repo
  // For now, we'll embed the config directly
  const config: RouterConfig = {
    router: {
      sdk_retries: 0,
      cooldown_seconds: [60, 120, 240, 480, 900],
      safety_margin: 0.15,
      max_prompt_tokens: {
        groq: 6000,
        default: 24000,
      },
      timeout_ms: 12000,
    },
    tiers: {
      fast: ['groq', 'nim', 'cloudflare', 'openrouter_free', 'gemini_flash', 'sensenova', 'deepseek', 'moonshot'],
      reasoning: ['nim', 'groq', 'opencode_zen', 'gemini_flash', 'openrouter_free', 'sensenova', 'deepseek', 'moonshot'],
      coder: ['opencode_zen', 'nim', 'groq', 'cloudflare', 'openrouter_free', 'sensenova', 'deepseek', 'moonshot'],
      vision: ['nim', 'gemini_flash', 'openrouter_free', 'cloudflare', 'sensenova'],
      consultants: ['gemini_flash', 'groq', 'nim', 'cloudflare', 'sensenova', 'deepseek'],
      embeddings: ['cloudflare', 'gemini_flash'],
      speech: ['groq', 'cloudflare'],
    },
    providers: {
      groq: {
        base_url: 'https://api.groq.com/openai/v1',
        key_env: 'GROQ_API_KEY',
        limits: {
          per: 'model',
          rpm: 30,
          rpd: 1000,
          tpm: 8000,
          tpd: 200000,
        },
        reset: 'from_headers',
        models: [
          { id: 'groq_llama3_70b', api_model: 'llama-3.3-70b-versatile', tier: ['fast', 'reasoning'], context: 131072 },
          { id: 'groq_llama3_8b', api_model: 'llama-3.1-8b-instant', tier: ['fast'], context: 131072 },
          { id: 'groq_gpt_oss_120b', api_model: 'openai/gpt-oss-120b', tier: ['reasoning', 'coder'], context: 131072 },
          { id: 'groq_gpt_oss_20b', api_model: 'openai/gpt-oss-20b', tier: ['fast', 'coder'], context: 131072 },
          { id: 'groq_qwen3_32b', api_model: 'qwen/qwen3-32b', tier: ['reasoning', 'coder'], context: 131072 },
          { id: 'groq_llama3_1_70b', api_model: 'llama-3.3-70b-versatile', tier: ['reasoning', 'coder'], context: 131072 },
          { id: 'groq_whisper', api_model: 'whisper-large-v3', tier: ['speech'], context: 0, modalities: ['audio'] },
        ],
      },
      nim: {
        base_url: 'https://integrate.api.nvidia.com/v1',
        key_env: 'NVIDIA_API_KEY',
        limits: {
          per: 'account',
          rpm: 40,
          rpd: 10000,
        },
        reset: 'from_headers',
        notes: 'Phone verification required; keys expire after 6 months',
        models: [
          { id: 'nim_nemotron_3_ultra', api_model: 'nvidia/llama-3.1-nemotron-ultra-253b-v1', tier: ['reasoning', 'coder'], context: 131072 },
          { id: 'nim_llama_3_1_405b', api_model: 'meta/llama-3.1-405b-instruct', tier: ['reasoning'], context: 131072 },
          { id: 'nim_nemotron_4_340b', api_model: 'nvidia/nemotron-4-340b-instruct', tier: ['reasoning', 'coder'], context: 4096 },
          { id: 'nim_code_llama_70b', api_model: 'meta/codellama-70b', tier: ['coder'], context: 16384 },
          { id: 'nim_nv_embed_qa', api_model: 'nvidia/llama-3.2-nv-embedqa-1b-v2', tier: ['embeddings'], context: 0, modalities: ['embeddings'] },
          { id: 'nim_cosmos_reason1', api_model: 'nvidia/cosmos-reason1-7b', tier: ['reasoning'], context: 32768 },
          { id: 'nim_vl', api_model: 'meta/llama-3.2-90b-vision-instruct', tier: ['vision'], context: 131072, modalities: ['text', 'vision'] },
        ],
      },
      cloudflare: {
        base_url: 'https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/ai/run',
        key_env: 'CF_API_TOKEN',
        limits: {
          per: 'account',
          neurons_per_day: 10000,
        },
        reset: '00:00 UTC',
        models: [
          { id: 'cf_llama_3_1_8b', api_model: '@cf/meta/llama-3.1-8b-instruct', tier: ['fast', 'coder'], context: 131072 },
          { id: 'cf_llama_3_1_70b', api_model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', tier: ['reasoning'], context: 131072 },
          { id: 'cf_llama_3_2_3b', api_model: '@cf/meta/llama-3.2-3b-instruct', tier: ['fast'], context: 131072 },
          { id: 'cf_mistral_7b', api_model: '@cf/mistral/mistral-7b-instruct-v0.2', tier: ['fast'], context: 32768 },
          { id: 'cf_phi_3_5', api_model: '@cf/microsoft/phi-3-mini-4k-instruct', tier: ['fast', 'coder'], context: 4096 },
          { id: 'cf_flux', api_model: '@cf/black-forest-labs/flux-1-schnell', tier: ['vision'], context: 0, modalities: ['image'] },
          { id: 'cf_whisper', api_model: '@cf/openai/whisper', tier: ['speech'], context: 0, modalities: ['audio'] },
          { id: 'cf_bge_base', api_model: '@cf/baai/bge-base-en-v1.5', tier: ['embeddings'], context: 0, modalities: ['embeddings'] },
        ],
      },
      openrouter_free: {
        base_url: 'https://openrouter.ai/api/v1',
        key_env: 'OPENROUTER_API_KEY',
        limits: {
          per: 'account',
          rpm: 20,
          rpd: 50,
        },
        reset: 'from_headers',
        role: 'gateway',
        gateway: true,
        gateway_kind: 'aggregator',
        notes:
          'Gateway over many upstream providers. Free tier is 20 rpm / 50 rpd; the 1,000/day tier needs a purchase, so this stays a spare. Model ids are OpenRouter\'s real ids so the gateway is functional, not paper.',
        models: [
          // Fast, high-volume text.
          { id: 'liquid/lfm-3-1.7b:free', tier: ['fast'], context: 262144 },
          { id: 'google/gemma-4-26b-a4b-it:free', tier: ['fast', 'vision'], context: 262144, modalities: ['text', 'vision'] },
          // Reasoning.
          { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', tier: ['reasoning'], context: 1000000 },
          { id: 'nvidia/nemotron-3.5-lightning:free', tier: ['reasoning'], context: 1000000 },
          { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', tier: ['reasoning'], context: 256000 },
          // Coder and agents.
          { id: 'meta/muse-ember-1.1:free', tier: ['coder', 'reasoning'], context: 1048576 },
          { id: 'recursive/flint-v1.1:free', tier: ['coder'], context: 262144 },
          // Vision.
          { id: 'nvidia/nemotron-3.5-super-vl:free', tier: ['vision'], context: 1000000, modalities: ['text', 'vision'] },
          { id: 'google/gemma-4-31b-it:free', tier: ['vision', 'fast'], context: 262144, modalities: ['text', 'vision'] },
        ],
      },
      gemini_flash: {
        base_url: 'https://generativelanguage.googleapis.com/v1beta',
        key_env: 'GEMINI_API_KEY',
        limits: {
          per: 'project',
          rpd: 20,
        },
        reset: 'midnight America/Los_Angeles',
        notes: 'Free-tier prompts may train models outside EEA/UK/CH',
        models: [
          { id: 'gemini_1_5_flash', api_model: 'gemini-2.5-flash', tier: ['fast', 'reasoning', 'vision'], context: 1048576, modalities: ['text', 'vision'] },
          { id: 'gemini_1_5_flash_lite', api_model: 'gemini-2.5-flash-lite', tier: ['fast'], context: 1048576 },
          { id: 'gemini_embedding', api_model: 'text-embedding-004', tier: ['embeddings'], context: 0, modalities: ['embeddings'] },
        ],
      },
      opencode_zen: {
        base_url: 'https://opencode.ai/zen/v1',
        via: 'opencode_session',
        limits: { per: 'account' },
        reset: 'from_headers',
        notes: 'Free models gated to OpenCode sessions; prompts may be used for training',
        models: [
          { id: 'opencode_zen_coder', tier: ['coder'], context: 128000 },
          { id: 'opencode_zen_reasoning', tier: ['reasoning'], context: 128000 },
        ],
      },
      // SenseTime SenseNova. OpenAI-compatible endpoint, so it routes through
      // the same /chat/completions path as the other hosted providers. The API
      // model ids below are the provider's published ids; check GET /models on
      // the same base URL for your account and override the host with
      // SENSENOVA_BASE_URL when your region uses a different endpoint.
      sensenova: {
        base_url: env.SENSENOVA_BASE_URL ?? 'https://api.sensenova.cn/compatible-mode/v1',
        key_env: 'SENSENOVA_API_KEY',
        limits: {
          per: 'account',
          rpm: 20,
          rpd: 1000,
        },
        reset: 'from_headers',
        notes:
          'SenseNova (SenseTime) via the OpenAI-compatible endpoint. Multilingual, including Arabic and Chinese. No free-tier guarantee is assumed: a missing key skips the provider instead of failing the whole request. Limits are conservative estimates; adjust to your plan.',
        models: [
          { id: 'sensenova_6_9_flash', api_model: 'sensenova-6.9-flash', tier: ['fast', 'reasoning', 'coder'], context: 131072 },
          { id: 'sensenova_v6_5_turbo', api_model: 'SenseNova-V6-5-Turbo', tier: ['fast', 'vision'], context: 131072, modalities: ['text', 'vision'] },
          { id: 'sensenova_v6_5_pro', api_model: 'SenseNova-V6-5-Pro', tier: ['reasoning', 'coder'], context: 131072 },
        ],
      },
      // DeepSeek: OpenAI-compatible, strong reasoning and code at low cost.
      deepseek: {
        base_url: 'https://api.deepseek.com/v1',
        key_env: 'DEEPSEEK_API_KEY',
        limits: { per: 'account', rpm: 60, rpd: 10000 },
        reset: 'from_headers',
        notes: 'Paid per token; no free tier assumed. Missing key means the provider is skipped. Limits are estimates; adjust to your plan.',
        models: [
          { id: 'deepseek_chat', api_model: 'deepseek-chat', tier: ['fast', 'coder'], context: 131072 },
          { id: 'deepseek_reasoner', api_model: 'deepseek-reasoner', tier: ['reasoning'], context: 131072 },
        ],
      },
      // Moonshot (Kimi): OpenAI-compatible, long context, strong Chinese.
      moonshot: {
        base_url: 'https://api.moonshot.cn/v1',
        key_env: 'MOONSHOT_API_KEY',
        limits: { per: 'account', rpm: 20, rpd: 1000 },
        reset: 'from_headers',
        notes: 'Paid per token; verify the Kimi model id against GET /models for your account. Limits are estimates; adjust to your plan.',
        models: [
          { id: 'moonshot_kimi_k2', api_model: 'kimi-k2-0711-preview', tier: ['reasoning', 'coder'], context: 262144 },
          { id: 'moonshot_v1_128k', api_model: 'moonshot-v1-128k', tier: ['fast'], context: 131072 },
        ],
      },
    },
  };

  // FreeLLMAPI: local OpenAI-compatible gateway. Always in the registry so an
  // account can connect it; routing skips it until a key exists.
  config.providers.freellmapi = {
    base_url: env.FREELLMAPI_BASE_URL ?? 'http://127.0.0.1:31415/v1',
    key_env: 'FREELLMAPI_API_KEY',
    dynamic: true,
    default_tier: ['fast', 'reasoning', 'coder'],
    default_context: 131072,
    limits: {
      per: 'account',
      rpm: 60,
      rpd: 2000,
    },
    reset: 'from_headers',
    role: 'gateway',
    gateway: true,
    gateway_kind: 'aggregator',
    notes:
      'Local FreeLLMAPI gateway (OpenAI-compatible). Its model list is read from GET /models and cached, so every upstream model the gateway exposes becomes routable. Limits are estimates for a self-hosted gateway.',
    models: [
      { id: 'auto', tier: ['fast', 'reasoning', 'coder'], context: 131072 },
    ],
  };

  // OmniRoute: OpenAI-compatible aggregator over hundreds of upstream providers.
  // The host depends on the deployment, so it is routable only once
  // OMNIROUTE_BASE_URL is set; its model list is discovered at runtime.
  config.providers.omniroute = {
    base_url: env.OMNIROUTE_BASE_URL ?? '',
    key_env: 'OMNIROUTE_API_KEY',
    dynamic: true,
    requires_base_url: true,
    default_tier: ['fast', 'reasoning', 'coder'],
    default_context: 131072,
    limits: {
      per: 'account',
      rpm: 120,
      rpd: 5000,
    },
    reset: 'from_headers',
    role: 'gateway',
    gateway: true,
    gateway_kind: 'aggregator',
    notes:
      'OmniRoute / OpenAI-compatible aggregator: one key reaches hundreds of upstream models, discovered from GET /models. Set OMNIROUTE_BASE_URL to your gateway endpoint.',
    models: [],
  };

  for (const tier of ['fast', 'reasoning', 'coder', 'vision'] as const) {
    config.tiers[tier] = [...config.tiers[tier], 'freellmapi', 'omniroute'];
  }

  cachedConfig = config;
  return config;
}

export function getCachedConfig(): RouterConfig | null {
  return cachedConfig;
}

export function invalidateCache(): void {
  cachedConfig = null;
}

/** Every provider marked as a gateway, with the free models it exposes. */
export function listGateways(config: RouterConfig): Array<{
  id: string;
  kind: string;
  free_models: number;
  tiers: string[];
}> {
  return Object.entries(config.providers)
    .filter(([, provider]) => provider.gateway === true)
    .map(([id, provider]) => ({
      id,
      kind: provider.gateway_kind ?? 'aggregator',
      free_models: provider.models.length,
      tiers: [...new Set(provider.models.flatMap((model) => model.tier))],
    }));
}

/** All gateway model ids across every gateway, useful for capacity reporting. */
export function gatewayModelIds(config: RouterConfig): string[] {
  return Object.values(config.providers)
    .filter((provider) => provider.gateway === true)
    .flatMap((provider) => provider.models.map((model) => model.id));
}
