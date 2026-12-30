// Core type definitions for OSS Work

export type ModelTier = 'fast' | 'reasoning' | 'coder' | 'vision' | 'consultants' | 'embeddings' | 'speech';

export interface ChatMessage {
  id: string;
  session_id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  attachments?: Attachment[];
  created_at: string;
}

export interface ProjectWorkflowParams {
  projectId: string;
  accountId: string;
  spec: ProjectSpec;
}

export interface TeamWorkflowParams {
  projectId: string;
  team: string;
  taskId: string;
}

export interface WorkflowStatus {
  instance_id: string;
  state: 'running' | 'paused' | 'completed' | 'failed' | 'cancelled' | 'unknown';
  current_step: string;
  completed_steps: string[];
  error?: string;
}

export interface ProjectState {
  project: Project;
  stage: ProjectStage;
  status: 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
  current_tasks: Task[];
  completed_stages: string[];
  evidence_bundles: Record<string, EvidenceBundle>;
  contracts: Contracts | null;
  connection_plan: ConnectionPlan | null;
  plan?: ProjectPlan | null;
  research?: ResearchReport | null;
  licenses?: LicenseReport | null;
  /** M5: per-team triad runs, keyed by team. */
  triads?: Record<string, TriadRun>;
  /** M9: stage checkpoints for /undo, oldest first. */
  stage_checkpoints?: StageCheckpoint[];
}

/**
 * A checkpoint taken just before a stage is marked complete, so /undo can
 * return the project to the state it had before that stage ran.
 */
export interface StageCheckpoint {
  /** The stage this checkpoint guards. */
  stage: string;
  /** Git tag the runner creates for this stage (brief 12.4). */
  git_tag: string;
  taken_at: string;
  /** Mutable project state to restore if this stage is undone. */
  snapshot: {
    stage: ProjectStage;
    status: ProjectState['status'];
    current_tasks: Task[];
    completed_stages: string[];
    evidence_bundles: Record<string, EvidenceBundle>;
    contracts: Contracts | null;
    connection_plan: ConnectionPlan | null;
    plan: ProjectPlan | null;
    research: ResearchReport | null;
    licenses: LicenseReport | null;
    triads: Record<string, TriadRun>;
  };
}

export type TaskType = 'build_new' | 'extend' | 'clean_code' | 'clean_data' | 'automation' | 'chat';

export type ProjectStage = 'P0' | 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6' | 'P7' | 'P8' | 'P9' | 'P10' | 'P11' | 'P12';

export type TaskState = 'queued' | 'running' | 'refining' | 'reviewing' | 'sent_back' | 'escalated' | 'approved' | 'merged' | 'failed';

export type EnvelopeStatus = 'done' | 'blocked' | 'failed';

export type GateKind = 'A' | 'B' | 'spec' | 'publish';

export type GateDecision = 'approve' | 'edit' | 'cancel';

export type ConnectionMethod = 'oauth_pkce' | 'api_key' | 'browser_session' | 'manual' | 'session' | 'self_hosted';

export type ConnectionStatus = 'not_connected' | 'connecting' | 'connected' | 'expired' | 'revoked' | 'skipped';

export type PlatformCategory = 'model_provider' | 'task_platform' | 'browser_platform';

export type ToolClass = 'O' | 'L' | 'M' | 'W' | 'X';

export type ToolStatus = 'unknown' | 'ok' | 'limited' | 'manual-only' | 'unavailable';

export type RiskTier = 'R0' | 'R1' | 'R2' | 'R3';

export type ChangeClass = 'O' | 'A' | 'S';

export type AutonomyLevel = 'L0' | 'L1' | 'L2' | 'L3';

export type ProofLevel = 'P0' | 'P1' | 'P2' | 'P3' | 'P4';

// Configuration types
export interface ModelProvider {
  id: string;
  name: string;
  status: 'ok' | 'limited' | 'unavailable';
}

export interface ProviderConfig {
  base_url: string;
  key_env?: string;
  via?: string;
  limits?: ProviderLimits;
  reset?: string;
  models: ModelConfig[];
  role?: string;
  notes?: string;
  category?: string;
  /**
   * A dynamic provider discovers its model list from `GET {base_url}/models`
   * at runtime (aggregator gateways expose hundreds of upstream models that
   * would go stale if they were hardcoded here).
   */
  dynamic?: boolean;
  /** Routable only when base_url is set; used by custom gateway endpoints. */
  requires_base_url?: boolean;
  /** Tiers applied to models discovered at runtime. */
  default_tier?: ModelTier[];
  /** Context window applied to models discovered at runtime. */
  default_context?: number;
  /**
   * A gateway aggregates many upstream providers/models behind one endpoint and
   * one key (for example OpenRouter). Gateways widen provider diversity and are
   * the cheapest way to add free models, but their free tier is usually the
   * tightest, so they stay a spare rather than a primary.
   */
  gateway?: boolean;
  gateway_kind?: 'aggregator' | 'router';
  /**
   * A local provider runs on the user's own machine (for example an Ollama
   * endpoint). Only local providers may serve a Confidential-mode project;
   * hosted tiers are never allowed to see it.
   */
  local?: boolean;
}

export interface ProviderLimits {
  per: 'model' | 'account' | 'project';
  rpm?: number;
  rpd?: number;
  tpm?: number;
  tpd?: number;
  neurons_per_day?: number;
}

export interface ModelConfig {
  /** Stable internal id used by routing, quotas, capabilities and tests. */
  id: string;
  /**
   * The provider's real API model id, sent verbatim in the request. It differs
   * from `id` whenever the internal id is a friendly alias, and keeping both
   * means routing keys never have to change when a provider renames a model.
   */
  api_model?: string;
  tier: ModelTier[];
  context: number;
  modalities?: string[];
  /** Languages the model is documented to answer in. */
  languages?: string[];
}

export interface RouterConfig {
  router: {
    sdk_retries: number;
    cooldown_seconds: number[];
    safety_margin: number;
    max_prompt_tokens: Record<string, number>;
    timeout_ms?: number;
  };
  tiers: Record<ModelTier, string[]>;
  providers: Record<string, ProviderConfig>;
}

export interface CapabilityProvider {
  id: string;
  path: 'api' | 'browser';
  model?: string;
  tools?: string[];
  automation?: boolean | 'consent_required';
  rank: number;
}

export interface SubstitutionConfig {
  failures_before_switch: number;
  cooldown_minutes: number[];
  min_vetting_score: number;
}

export interface CapabilityConfig {
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  acceptance: string[];
  providers: CapabilityProvider[];
  substitution: SubstitutionConfig;
}

export interface CapabilitiesConfig {
  capabilities: Record<string, CapabilityConfig>;
}

export interface ToolConfig {
  class: ToolClass;
  status: ToolStatus;
  probe?: string;
  auth?: string;
  scopes?: string[];
  notes?: string;
  path?: 'api' | 'browser';
  automation?: boolean | 'consent_required';
  daily_credits?: number;
  role?: string;
  category?: string;
  required_for?: string[];
  optional_for?: string[];
  signup_url?: string;
  free_tier?: string;
  needs_card?: boolean;
}

export interface ToolsConfig {
  tools: Record<string, ToolConfig>;
}

export interface PlatformConfig {
  auth_method: ConnectionMethod;
  scopes?: string[];
  key_url?: string;
  needs_card: boolean;
  free_tier: string;
  automation_allowed: boolean | 'consent_required';
  signup_url?: string;
  probe: string;
  notes?: string;
  category: PlatformCategory;
  required_for?: string[];
  optional_for?: string[];
  daily_credits?: number;
  capability?: string | string[];
  status?: 'active' | 'excluded';
  /** True when this platform is a gateway aggregating many upstream providers. */
  gateway?: boolean;
  /** Explicit evidence that the platform's applicable license/terms passed B7 review. */
  license_permissive?: boolean;
}

export interface PlatformsConfig {
  platforms: Record<string, PlatformConfig>;
}

/**
 * Resolves which API key to use for a provider on a given call. The router
 * prefers an account's own key (from its per-account vault) over the deployer's
 * shared secret, so each account spends its own quota and keys never cross
 * accounts. Returning undefined means "no account key; use the fallback".
 */
export interface ProviderKeyResolver {
  resolve(provider: string): Promise<string | undefined>;
}

// Runtime types
export interface RouteParams {
  tier: ModelTier;
  taskType: string;
  difficulty: 'small' | 'medium' | 'large' | 'huge';
  contextTokens: number;
  outputFormat: 'json' | 'text';
  modality: 'text' | 'vision' | 'audio' | 'embeddings';
  latencyNeed: 'low' | 'medium' | 'high';
  riskTier: RiskTier;
  confidentiality: boolean;
  language: 'ar' | 'en';
  estimatedOutputTokens: number;
  /**
   * Optional conversation turns. When present the router sends them verbatim so
   * a role can hold a real conversation; when absent it builds a minimal task
   * prompt from the task type.
   */
  messages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  /**
   * Restricts the call to these providers. OS_V1 uses one chain per lane
   * (chat, work, companies) instead of the whole tier.
   */
  allowedProviders?: string[];
  /** Per-call provider timeout override (chat is shorter than build work). */
  timeoutMs?: number;
  /** Ask OpenAI-compatible providers to stream tokens (default true when a delta sink is given). */
  stream?: boolean;
}

export interface RankedCandidate {
  provider: string;
  model: string;
  score: number;
  fit: number;
  health: number;
  capacity: number;
}

export interface ModelCallResult {
  provider: string;
  model: string;
  response: unknown;
  usage: {
    tokens_in: number;
    tokens_out: number;
    latency_ms: number;
  };
}

export interface RouteExplanation {
  rankedCandidates: RankedCandidate[];
  chosen: RankedCandidate;
  reason: string;
}

export interface QuotaEntry {
  id: string;
  provider: string;
  model: string;
  tier: ModelTier;
  window_start: string;
  requests_used: number;
  tokens_used: number;
  tokens_in: number;
  tokens_out: number;
  latency_ms: number;
  limits: {
    requests: number;
    tokens: number;
  };
  resets_at: string;
  cooldown_until?: string;
  health_score: number;
  status:
    | 'ok'
    | 'limited'
    | 'exhausted'
    | 'cooldown'
    | 'auth_failed'
    | 'quota'
    | 'unavailable'
    | 'rejected'
    | 'timeout';
}

export interface ProviderCapacity {
  provider: string;
  model: string;
  remainingRequests: number;
  remainingTokens: number;
  resetsAt: string;
  inCooldown: boolean;
}

export interface TierStatus {
  providers: ProviderCapacity[];
  exhausted: boolean;
  earliestReset: string;
}

export interface QuotaStatus {
  tiers: Record<ModelTier, TierStatus>;
  totalUsedToday: number;
  limits: Record<string, number>;
}

// Project types
export interface ProjectSpec {
  id: string;
  type: TaskType;
  goal: string;
  users: string;
  features: string[];
  out_of_scope: string[];
  platform: string;
  project_type: string;
  data_sources: string[];
  auth_roles: string[];
  design_preferences: string[];
  languages: string[];
  integrations: string[];
  deployment_target: string;
  success_criteria: string[];
  confidential: boolean;
  private_repo: boolean;
  created_at: string;
}

export interface Project {
  id: string;
  account_id: string;
  session_id: string;
  type: TaskType;
  state: string;
  spec_version: number;
  confidential: boolean;
  created_at: string;
  updated_at: string;
}

export interface Contracts {
  spec_md: string;
  architecture_md: string;
  openapi_yaml: string;
  schema_sql: string;
  tokens_json: Record<string, unknown>;
  env_example: string;
  tasks_json: Record<string, unknown>;
  acceptance_tests: string[];
  /** Generated runnable test files, keyed by path relative to the project root. */
  files?: Record<string, string>;
}

export interface Task {
  id: string;
  project_id: string;
  team: string;
  owner_state: TaskState;
  loops: number;
  vendor_ids: string[];
  acceptance_tests: AcceptanceTest[];
  dependencies: string[];
  created_at: string;
  started_at?: string;
  completed_at?: string;
}

export interface AcceptanceTest {
  id: string;
  description: string;
  type: 'unit' | 'integration' | 'e2e' | 'contract' | 'security' | 'performance';
  command: string;
  expected: unknown;
}

export interface EvidenceBundle {
  stage: string;
  artifacts: Artifact[];
  envelopes: Envelope[];
  metrics: Metrics;
  created_at: string;
}

export interface Artifact {
  path: string;
  sha256: string;
  size: number;
  type: string;
}

export interface Envelope {
  id: string;
  task_id: string;
  role: string;
  team: string;
  stage: string;
  status: EnvelopeStatus;
  summary: string;
  artifacts: Artifact[];
  evidence: EvidenceItem[];
  metrics: Metrics;
  blockers: Blocker[];
  next_suggestions: string[];
  provider: ProviderInfo;
  started_at: string;
  ended_at: string;
}

export interface EvidenceItem {
  command: string;
  exit_code: number;
  output_excerpt: string;
  report_path?: string;
}

export interface Metrics {
  tests_passed: number;
  tests_failed: number;
  coverage?: number;
  duration_ms: number;
  size_bytes?: number;
}

export interface Blocker {
  description: string;
  needed: string;
}

export interface ProviderInfo {
  provider: string;
  model: string;
  tokens_in: number;
  tokens_out: number;
  latency_ms: number;
}

export interface ConnectionPlan {
  project_id: string;
  platforms: ConnectionPlanRow[];
  /** Platforms the factory refuses to use, with the reason. */
  skipped?: ConnectionPlanSkip[];
  created_at: string;
}

export interface ConnectionPlanSkip {
  platform: string;
  reason: string;
  needs_card: boolean;
}

export interface ConnectionPlanRow {
  platform: string;
  required: boolean;
  reason: string;
  needs_card: boolean;
  scopes: string[];
  free_tier: string;
  status: ConnectionStatus;
  category?: PlatformCategory;
}

// Planning stack (M4): REA, License, CTO and Architecture outputs.

export type ClaimConfidence = 'observed' | 'inferred' | 'unknown';

export type TaskSize = 'small' | 'medium' | 'large' | 'huge';

export interface ResearchCandidate {
  id: string;
  name: string;
  link: string;
  license: string;
  what_it_does: string;
  stack: string[];
  strengths: string[];
  gaps: string[];
  borrow: string[];
  claims: Record<string, ClaimConfidence>;
}

export interface ResearchReport {
  project_id: string;
  query: string;
  source: 'curated_catalog' | 'github_api';
  candidates: ResearchCandidate[];
  notes: string[];
  created_at: string;
}

export interface LicenseVerdict {
  candidate_id: string;
  name: string;
  license: string;
  verdict: 'reuse' | 'learn_only';
  reason: string;
  attribution_required: boolean;
  needs_runner_scan: boolean;
}

export interface LicenseReport {
  project_id: string;
  verdicts: LicenseVerdict[];
  tooling: string;
  created_at: string;
}

export interface PlanTask {
  id: string;
  team: string;
  title: string;
  size: TaskSize;
  dependencies: string[];
  acceptance_tests: AcceptanceTest[];
  platform: string;
  reason: string;
}

export interface ProjectPlan {
  project_id: string;
  tasks: PlanTask[];
  contracts: Contracts;
  active_teams: string[];
  skipped_teams: string[];
  eta_hours: number;
  critical_path: string[];
  connection_plan: ConnectionPlan;
  research: ResearchReport;
  licenses: LicenseReport;
  created_at: string;
  /** M9: past projects the plan was seeded from (knowledge base retrieval). */
  knowledge_refs?: KnowledgeRef[];
}

/** A pointer to a past project the knowledge base surfaced at planning time. */
export interface KnowledgeRef {
  project_id: string;
  task_type: string;
  outcome: 'success' | 'failure';
}

// M5: triad engine, declarative team graphs and the merge-ready checklist.

export type TriadRole = 'specialist' | 'engineer' | 'reviewer';

export type TriadState =
  | 'queued'
  | 'running'
  | 'refining'
  | 'reviewing'
  | 'sent_back'
  | 'escalated'
  | 'approved'
  | 'merged'
  | 'failed';

export type TriadEvent =
  | 'start'
  | 'submit_specialist'
  | 'submit_review'
  | 'send_back'
  | 'approve'
  | 'escalate'
  | 'waive'
  | 'merge'
  | 'fail';

export interface TriadSeat {
  role: TriadRole;
  /** Platform key from platforms.yaml, for example `groq` or `nim`. */
  platform: string;
  company: string;
  model_family: string;
  responsibilities: string[];
}

export interface TriadRoster {
  task_id: string;
  team: string;
  seats: TriadSeat[];
  diverse: boolean;
  rule: string;
}

export interface TeamGraph {
  id: string;
  label: string;
  branch: string;
  /** Task types this team can be woken for. */
  task_types: TaskType[];
  /** What the team hands over when its task finishes. */
  delivery: string[];
  /** Local tools the team needs; a missing tool blocks the team, it is not worked around. */
  tools_required: string[];
  /** Paths this team may write. Owners must be disjoint across teams. */
  owns: string[];
  depends_on: string[];
  build_command: string;
  lint_command: string;
  test_command: string;
  run_command: string;
  outputs: string[];
  domain_rules: string[];
  acceptance_tests: AcceptanceTest[];
  /** Set when the team cannot run here; the reason is evidence, not an excuse. */
  blocked_reason: string;
  blocked_missing: string[];
}

export interface MergeReadyCheck {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface MergeReadyReport {
  task_id: string;
  team: string;
  checks: MergeReadyCheck[];
  passed: boolean;
  blockers: string[];
  created_at: string;
}

export interface TeamEvidenceSubmission {
  task_id?: string;
  branch?: string;
  envelope: Envelope;
}

export interface TriadRun {
  id: string;
  project_id: string;
  task_id: string;
  team: string;
  branch: string;
  state: TriadState;
  send_backs: number;
  roster: TriadRoster;
  merge_ready: MergeReadyReport | null;
  evidence: Envelope | null;
  started_at: string;
  updated_at: string;
}

export interface Connection {
  id: string;
  account_id: string;
  platform: string;
  method: ConnectionMethod;
  scopes: string[];
  status: ConnectionStatus;
  expires_at?: string;
  created_at: string;
  last_used_at?: string;
}

// Event types
export interface ProjectEvent {
  event_id: number;
  type: string;
  json: unknown;
  created_at: string;
  [key: string]: unknown;
}

export interface SSEEvent {
  id: number;
  event: string;
  data: string;
  retry?: number;
}

// API Request/Response types
export interface ChatMessageRequest {
  message: string;
  session_id?: string;
  attachments?: Attachment[];
  device?: string;
}

export interface ChatMessageResponse {
  message_id: string;
  session_id: string;
}

export interface Attachment {
  name: string;
  type: string;
  size: number;
  sha256: string;
  url: string;
}

export interface AgentStartRequest {
  task: string;
  session_id: string;
  mode?: string;
  device?: string;
  resume?: boolean;
}

export interface AgentStartResponse {
  job_id: string;
}

export interface AnswerRequest {
  id: string;
  value: string;
}

export interface ControlRequest {
  action: 'pause' | 'resume' | 'stop' | 'lite' | 'undo' | 'budget';
  value?: string;
}

export interface QuotaStatusResponse {
  tier: ModelTier;
  resets_at: string;
  options: string[];
}

export interface HealthResponse {
  status: 'healthy' | 'degraded' | 'unhealthy';
  version: string;
  uptime_ms: number;
  checks: Record<string, boolean>;
}

// WebSocket types
export interface AgentWebSocketMessage {
  type: 'task' | 'snapshot' | 'result' | 'heartbeat' | 'handoff' | 'error';
  task_id?: string;
  platform?: string;
  goal?: string;
  budgets?: BrowserBudgets;
  snapshot?: BrowserSnapshot;
  result?: BrowserResult;
  error?: string;
}

export interface BrowserBudgets {
  max_actions: number;
  max_wait_minutes: number;
  max_actions_per_day: number;
}

export interface BrowserSnapshot {
  accessibility_tree: unknown;
  screenshot: string; // base64
  url: string;
  timestamp: string;
}

export interface BrowserResult {
  success: boolean;
  files: BrowserFile[];
  step_log: BrowserStep[];
  error?: string;
}

export interface BrowserFile {
  name: string;
  content: string; // base64
  mime_type: string;
}

export interface BrowserStep {
  action: string;
  selector?: string;
  url: string;
  timestamp: string;
  success: boolean;
  error?: string;
}

// Lease types
export interface Lease {
  id: string;
  account_id: string;
  connection_id: string;
  task_id: string;
  scope: string[];
  issued_at: string;
  expires_at: string;
  state: 'active' | 'expired' | 'revoked';
}

export interface LeaseGrantRequest {
  connection_id: string;
  task_id: string;
  scope: string[];
  duration_hours: number;
}

// Improvement types
export interface AdaptationProposal {
  id: string;
  class: ChangeClass;
  slot_id: string;
  change: Record<string, unknown>;
  golden_before: number;
  golden_after: number;
  state: 'proposed' | 'approved' | 'rejected' | 'applied' | 'rolled_back';
  rollback_ref: string;
  created_at: string;
  evidence: string[];
}


export interface CandidatePlatform {
  id: string;
  slot: string;
  platform: string;
  report: Record<string, unknown>;
  state: 'proposed' | 'approved' | 'rejected' | 'testing';
}

// Golden set types
export interface GoldenProject {
  id: string;
  name: string;
  type: TaskType;
  spec: ProjectSpec;
  expected_contracts: Contracts;
  expected_artifacts: string[];
  acceptance_criteria: AcceptanceTest[];
  created_at: string;
}

export interface EvaluationRun {
  id: string;
  suite_id: string;
  incumbent: string;
  challenger: string;
  day: number;
  composite_score: number;
  judge: string;
  report: Record<string, unknown>;
  created_at: string;
}

export interface Ranking {
  slot_id: string;
  version: number;
  order: string[];
  created_at: string;
}

export interface LKG {
  slot_id: string;
  ranking_version: number;
  adapter_versions: Record<string, number>;
  set_at: string;
}

export interface ChangeRecord {
  id: string;
  class: ChangeClass;
  slot_id: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  evidence: string[];
  status: 'watching' | 'promoted' | 'rolled_back' | 'quarantined';
  watch_until: string;
  created_at: string;
}

export interface QuarantineEntry {
  change_id: string;
  until: string;
  reason: string;
}

// Autonomy types
export interface AutonomyStatus {
  slot_id: string;
  level: AutonomyLevel;
  since: string;
  last_drill: string;
}

export interface DrillScenario {
  id: string;
  name: string;
  description: string;
  pass: boolean;
  details: string;
}

export interface DrillResult {
  run_id: string;
  scenarios: DrillScenario[];
  all_passed: boolean;
  audit_log: string[];
  created_at: string;
}

// Notification types
export interface Notification {
  id: string;
  account_id: string;
  type: 'gate' | 'escalation' | 'completion' | 'quota' | 'handoff' | 'connection' | 'improvement';
  title: string;
  body: string;
  data?: Record<string, unknown>;
  read: boolean;
  created_at: string;
}

// Settings
export interface UserSettings {
  account_id: string;
  language: 'ar' | 'en';
  theme: 'dark' | 'light';
  budget_mode: 'low' | 'normal' | 'max';
  private_repos: boolean;
  notifications: {
    browser: boolean;
    push: boolean;
    email: boolean;
  };
  lease_default_hours: number;
  max_lease_hours: number;
  strict_mode: boolean;
  created_at: string;
  updated_at: string;
}
