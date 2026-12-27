/**
 * Minimal Durable Object namespace surface used by the Worker.
 *
 * We intentionally avoid the fully generic `DurableObjectNamespace<T>` here:
 * its RPC inference triggers "type instantiation is excessively deep" in
 * TypeScript for our stub usage. The runtime shape is identical.
 */
export interface DoNamespace {
  idFromName(name: string): DurableObjectId;
  idFromString(id: string): DurableObjectId;
  newUniqueId(options?: unknown): DurableObjectId;
  get(id: DurableObjectId): any;
  getByName(name: string): any;
}

export interface Env {
  // Runtime configuration
  ENVIRONMENT: string;
  LOG_LEVEL: string;

  // Durable Objects
  ACCOUNT_DO: DoNamespace;
  PROJECT_DO: DoNamespace;
  WORKFLOW_DO: DoNamespace;

  // D1 Database
  DB: D1Database;

  // Queues
  TASK_QUEUE: Queue;

  // Workflows
  PROJECT_WORKFLOW: any;
  TEAM_WORKFLOW?: any;

  // KV
  CACHE_KV: KVNamespace;

  // R2
  ARTIFACTS_BUCKET: R2Bucket;

  // AI
  AI: Ai;

  // Assets
  ASSETS: Fetcher;

  // Optional runner dispatch (a repository-scoped GitHub token, never a
  // provider key). When absent, runner jobs stay queued with an honest state.
  GITHUB_ACTIONS_TOKEN?: string;
  GITHUB_REPO?: string;
  GITHUB_WORKFLOW_FILE?: string;
  GITHUB_DEFAULT_BRANCH?: string;

  /** When set, the runner callback must present this token. */
  RUNNER_CALLBACK_TOKEN?: string;

  // Preview and artifact hosts. When absent the preview/download routes say
  // so honestly instead of inventing a URL.
  PREVIEW_BASE_URL?: string;
  ARTIFACTS_BASE_URL?: string;

  // Nightly encrypted state export. Separate from VAULT_KEY on purpose: a
  // leaked backup key must not unlock provider keys. When absent the export
  // refuses to run rather than writing plaintext. Set with
  // `wrangler secret put BACKUP_KEY`.
  BACKUP_KEY?: string;
  /** When set (production), the manual backup trigger must present it. */
  BACKUP_TRIGGER_TOKEN?: string;

  // B6 resource governor: cap on concurrent team workflows. Defaults to
  // DEFAULT_MAX_TEAM_WORKFLOWS when unset.
  GOVERNOR_MAX_TEAM_WORKFLOWS?: string;

  // Secrets
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  GROQ_API_KEY: string;
  NVIDIA_API_KEY: string;
  CF_API_TOKEN: string;
  CF_ACCOUNT_ID: string;
  OPENROUTER_API_KEY: string;
  GEMINI_API_KEY: string;
  JWT_SECRET: string;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;

  // FreeLLMAPI local gateway (optional). When FREELLMAPI_API_KEY is present the
  // router exposes it as a gateway; the base URL defaults to the local desktop
  // app and can be pointed elsewhere with FREELLMAPI_BASE_URL.
  FREELLMAPI_API_KEY?: string;
  FREELLMAPI_BASE_URL?: string;

  // OpenAI-compatible providers wired the same way. Each is optional: a provider
  // whose key is absent is skipped during routing instead of failing the call.
  SENSENOVA_API_KEY?: string;
  /** Overrides the SenseNova host, e.g. a regional compatible-mode endpoint. */
  SENSENOVA_BASE_URL?: string;
  DEEPSEEK_API_KEY?: string;
  MOONSHOT_API_KEY?: string;

  // Aggregator gateways. One key reaches hundreds of upstream models; the model
  // list is discovered from GET /models and cached.
  OMNIROUTE_API_KEY?: string;
  /** Required for OmniRoute: the gateway endpoint depends on the deployment. */
  OMNIROUTE_BASE_URL?: string;

  // Per-account provider-key vault. Required to store any connected key; the
  // vault refuses to write plaintext when it is absent. Set with
  // `wrangler secret put VAULT_KEY`.
  VAULT_KEY?: string;
}
