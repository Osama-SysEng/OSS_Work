import type { CapabilitiesConfig, CapabilityConfig } from '../types';

let cachedConfig: CapabilitiesConfig | null = null;

export async function loadCapabilitiesConfig(): Promise<CapabilitiesConfig> {
  if (cachedConfig) {
    return cachedConfig;
  }

  const config: CapabilitiesConfig = {
    capabilities: {
      code_generation: {
        input: {
          task: 'string',
          contracts: 'object',
          acceptance_tests: 'array',
          files: 'object',
        },
        output: {
          files: 'object',
          evidence: 'object',
        },
        acceptance: [
          'build_passes',
          'tests_pass',
          'lint_passes',
          'matches_contracts',
        ],
        providers: [
          { id: 'opencode', path: 'api', rank: 1 },
          { id: 'opencode_nim', path: 'api', rank: 2 },
          { id: 'opencode_groq', path: 'api', rank: 3 },
          { id: 'opencode_cloudflare', path: 'api', rank: 4 },
          { id: 'opencode_openrouter', path: 'api', rank: 5 },
          { id: 'clixad', path: 'browser', automation: 'consent_required', rank: 6 },
          { id: 'freecode', path: 'browser', automation: 'consent_required', rank: 7 },
          { id: 'creonai', path: 'browser', automation: 'consent_required', rank: 8 },
          { id: 'v0_platform', path: 'browser', automation: 'consent_required', rank: 9 },
        ],
        substitution: {
          failures_before_switch: 3,
          cooldown_minutes: [60, 240, 1440],
          min_vetting_score: 80,
        },
      },
      database_design: {
        input: {
          schema_requirements: 'object',
          existing_schema: 'object?',
        },
        output: {
          migrations: 'array',
          schema_sql: 'string',
          seed_data: 'object?',
        },
        acceptance: [
          'migrations_run_up_down',
          'queries_return_expected',
          'constraints_valid',
        ],
        providers: [
          { id: 'nim', path: 'api', model: 'nim_nemotron_3_ultra', rank: 1 },
          { id: 'groq', path: 'api', model: 'groq_llama3_1_70b', rank: 2 },
          { id: 'opencode_zen', path: 'api', model: 'opencode_zen_reasoning', rank: 3 },
          { id: 'cloudflare', path: 'api', model: 'cf_llama_3_1_70b', rank: 4 },
          { id: 'ask_schema', path: 'browser', automation: 'consent_required', rank: 5 },
          { id: 'ask2sql', path: 'browser', automation: 'consent_required', rank: 6 },
          { id: 'sql_ai', path: 'browser', automation: 'consent_required', rank: 7 },
        ],
        substitution: {
          failures_before_switch: 3,
          cooldown_minutes: [60, 240, 1440],
          min_vetting_score: 80,
        },
      },
      data_analysis: {
        input: {
          dataset: 'object',
          task: 'string',
          hypotheses: 'array?',
        },
        output: {
          cleaned_data: 'object',
          script: 'string',
          report: 'object',
          reproducibility: 'object',
        },
        acceptance: [
          'reproducible_run',
          'key_numbers_rederived',
          'assumptions_documented',
        ],
        providers: [
          { id: 'opencode', path: 'api', tools: ['pandas', 'polars', 'duckdb'], rank: 1 },
          { id: 'nim', path: 'api', model: 'nim_nemotron_3_ultra', rank: 2 },
          { id: 'groq', path: 'api', model: 'groq_qwen_2_5_72b', rank: 3 },
          { id: 'spaninsight', path: 'browser', automation: 'consent_required', rank: 4 },
          { id: 'formulai', path: 'browser', automation: 'consent_required', rank: 5 },
        ],
        substitution: {
          failures_before_switch: 3,
          cooldown_minutes: [60, 240, 1440],
          min_vetting_score: 80,
        },
      },
      ui_design: {
        input: {
          design_tokens: 'object',
          screens: 'array',
          user_flows: 'array',
        },
        output: {
          components: 'object',
          screens_html: 'object',
          design_tokens: 'object',
          accessibility_report: 'object',
        },
        acceptance: [
          'contrast_aa_passes',
          'layout_checks_pass',
          'rtl_ready',
          'tokens_consistent',
        ],
        providers: [
          { id: 'nim', path: 'api', model: 'nim_nemotron_3_ultra', rank: 1 },
          { id: 'gemini', path: 'api', model: 'gemini_1_5_flash', rank: 2 },
          { id: 'groq', path: 'api', model: 'groq_llama3_1_70b', rank: 3 },
          { id: 'v0_platform', path: 'browser', automation: 'consent_required', rank: 4 },
          { id: 'uxmagic', path: 'browser', automation: 'consent_required', rank: 5 },
          { id: 'mosrin_ai', path: 'browser', automation: 'consent_required', rank: 6 },
          { id: 'google_stitch', path: 'browser', automation: 'consent_required', rank: 7 },
        ],
        substitution: {
          failures_before_switch: 3,
          cooldown_minutes: [60, 240, 1440],
          min_vetting_score: 80,
        },
      },
      image_generation: {
        input: {
          prompt: 'string',
          size: 'string',
          count: 'integer',
          style: 'string?',
        },
        output: {
          files: 'array',
          metadata: 'object',
        },
        acceptance: [
          'size_match',
          'license_ok',
          'prompt_match_vision',
        ],
        providers: [
          { id: 'cloudflare_flux', path: 'api', model: 'cf_flux', rank: 1 },
          { id: 'leonardo', path: 'browser', automation: 'consent_required', rank: 2 },
          { id: 'firefly', path: 'browser', automation: 'consent_required', rank: 3 },
          { id: 'bing_images', path: 'browser', automation: 'consent_required', rank: 4 },
        ],
        substitution: {
          failures_before_switch: 3,
          cooldown_minutes: [60, 240, 1440],
          min_vetting_score: 80,
        },
      },
      video: {
        input: {
          prompt: 'string',
          duration: 'integer',
          aspect_ratio: 'string',
        },
        output: {
          file: 'string',
          metadata: 'object',
        },
        acceptance: [
          'ffprobe_checks',
          'vision_spot_check',
        ],
        providers: [
          { id: 'playwright_ffmpeg', path: 'api', tools: ['playwright', 'ffmpeg'], rank: 1 },
          { id: 'google_flow', path: 'browser', automation: 'consent_required', rank: 2 },
          { id: 'pixverse', path: 'browser', automation: 'consent_required', rank: 3 },
        ],
        substitution: {
          failures_before_switch: 3,
          cooldown_minutes: [60, 240, 1440],
          min_vetting_score: 80,
        },
      },
      '3d': {
        input: {
          prompt: 'string',
          format: 'string',
          polycount_limit: 'integer?',
        },
        output: {
          file: 'string',
          metadata: 'object',
        },
        acceptance: [
          'render_check',
          'file_size_limit',
        ],
        providers: [
          { id: 'blender_scripts', path: 'api', tools: ['blender'], rank: 1 },
          { id: 'trellis', path: 'api', model: 'trellis', rank: 2 },
          { id: 'triposr', path: 'api', model: 'triposr', rank: 3 },
          { id: 'create3d_io', path: 'browser', automation: 'consent_required', rank: 4 },
          { id: 'mesh_y', path: 'browser', automation: 'consent_required', rank: 5 },
        ],
        substitution: {
          failures_before_switch: 3,
          cooldown_minutes: [60, 240, 1440],
          min_vetting_score: 80,
        },
      },
      voice: {
        input: {
          text: 'string',
          language: 'string',
          voice: 'string?',
        },
        output: {
          audio_file: 'string',
          metadata: 'object',
        },
        acceptance: [
          'stt_round_trip',
          'quality_check',
        ],
        providers: [
          { id: 'kokoro', path: 'api', model: 'kokoro', rank: 1 },
          { id: 'groq_orpheus', path: 'api', model: 'groq_whisper', rank: 2 },
          { id: 'freetts_ai', path: 'browser', automation: 'consent_required', rank: 3 },
          { id: 'playht', path: 'browser', automation: 'consent_required', rank: 4 },
          { id: 'aikizi', path: 'browser', automation: 'consent_required', rank: 5 },
        ],
        substitution: {
          failures_before_switch: 3,
          cooldown_minutes: [60, 240, 1440],
          min_vetting_score: 80,
        },
      },
      research: {
        input: {
          query: 'string',
          filters: 'object?',
        },
        output: {
          projects: 'array',
          licenses: 'array',
        },
        acceptance: [
          'links_verified',
          'licenses_verified',
        ],
        providers: [
          { id: 'searxng', path: 'api', rank: 1 },
          { id: 'github_api', path: 'api', rank: 2 },
          { id: 'exa', path: 'api', rank: 3 },
          { id: 'tavily', path: 'api', rank: 4 },
          { id: 'you_com', path: 'browser', automation: 'consent_required', rank: 5 },
          { id: 'ai2json', path: 'browser', automation: 'consent_required', rank: 6 },
        ],
        substitution: {
          failures_before_switch: 3,
          cooldown_minutes: [60, 240, 1440],
          min_vetting_score: 80,
        },
      },
      license_check: {
        input: {
          paths: 'array',
          dependencies: 'object',
        },
        output: {
          verdicts: 'array',
          sbom: 'object',
        },
        acceptance: [
          'verdicts_agree_two_tools',
        ],
        providers: [
          { id: 'scancode', path: 'api', rank: 1 },
          { id: 'fossology', path: 'api', rank: 2 },
          { id: 'fossa', path: 'browser', automation: 'consent_required', rank: 3 },
        ],
        substitution: {
          failures_before_switch: 3,
          cooldown_minutes: [60, 240, 1440],
          min_vetting_score: 80,
        },
      },
      social_post: {
        input: {
          project: 'object',
          evidence: 'object',
          platforms: 'array',
        },
        output: {
          posts: 'object',
          media: 'array',
        },
        acceptance: [
          'checklist_passes',
        ],
        providers: [
          { id: 'linkedin_api', path: 'api', rank: 1 },
          { id: 'postiz', path: 'api', rank: 2 },
          { id: 'robinreach', path: 'browser', automation: 'consent_required', rank: 3 },
          { id: 'voholabs_studio', path: 'browser', automation: 'consent_required', rank: 4 },
        ],
        substitution: {
          failures_before_switch: 3,
          cooldown_minutes: [60, 240, 1440],
          min_vetting_score: 80,
        },
      },
      deploy: {
        input: {
          project: 'object',
          target: 'string',
          config: 'object',
        },
        output: {
          url: 'string',
          status: 'string',
        },
        acceptance: [
          'http_200',
          'health_endpoint_ok',
        ],
        providers: [
          { id: 'github_pages', path: 'api', rank: 1 },
          { id: 'cloudflare_pages', path: 'api', rank: 2 },
          { id: 'cloudflare_workers', path: 'api', rank: 3 },
          { id: 'render', path: 'api', rank: 4 },
        ],
        substitution: {
          failures_before_switch: 3,
          cooldown_minutes: [60, 240, 1440],
          min_vetting_score: 80,
        },
      },
      automation: {
        input: {
          workflow: 'object',
          services: 'array',
        },
        output: {
          workflow_export: 'object',
          docker_compose: 'string',
          demo_run: 'object',
          documentation: 'string',
        },
        acceptance: [
          'demo_run_passes',
          'idempotent',
          'credentials_env_only',
        ],
        providers: [
          { id: 'n8n', path: 'api', rank: 1 },
          { id: 'activepieces', path: 'api', rank: 2 },
          { id: 'flowise', path: 'api', rank: 3 },
        ],
        substitution: {
          failures_before_switch: 3,
          cooldown_minutes: [60, 240, 1440],
          min_vetting_score: 80,
        },
      },
      consultant: {
        input: {
          project: 'object',
          lens: 'string',
        },
        output: {
          report: 'object',
          findings: 'array',
        },
        acceptance: [
          'no_open_blocker',
        ],
        providers: [
          { id: 'gemini_architecture', path: 'api', model: 'gemini_1_5_flash', rank: 1 },
          { id: 'groq_coding', path: 'api', model: 'groq_llama3_1_70b', rank: 2 },
          { id: 'nim_independent', path: 'api', model: 'nim_nemotron_3_ultra', rank: 3 },
          { id: 'cloudflare_fallback', path: 'api', model: 'cf_llama_3_1_70b', rank: 4 },
          { id: 'soriela', path: 'browser', automation: 'consent_required', rank: 5 },
          { id: 'freetoolr', path: 'browser', automation: 'consent_required', rank: 6 },
        ],
        substitution: {
          failures_before_switch: 3,
          cooldown_minutes: [60, 240, 1440],
          min_vetting_score: 80,
        },
      },
    },
  };

  cachedConfig = config;
  return config;
}

export function getCapability(slotId: string): CapabilityConfig | undefined {
  return cachedConfig?.capabilities[slotId];
}

export function getAllCapabilities(): Record<string, CapabilityConfig> {
  return cachedConfig?.capabilities || {};
}

export function invalidateCache(): void {
  cachedConfig = null;
}
