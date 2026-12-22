import type { ToolsConfig, ToolConfig } from '../types';

let cachedConfig: ToolsConfig | null = null;

export async function loadToolsConfig(): Promise<ToolsConfig> {
  if (cachedConfig) {
    return cachedConfig;
  }

  const config: ToolsConfig = {
    tools: {
      // Research & Discovery
      searxng: { class: 'O', status: 'unknown', probe: 'GET /search?q=test&format=json', notes: 'Self-hosted or public instance' },
      exa: { class: 'M', status: 'unknown', probe: 'POST /search', notes: 'Monthly credits, no card' },
      tavily: { class: 'M', status: 'unknown', probe: 'POST /search', notes: 'Monthly credits, no card' },
      github_api: { class: 'O', status: 'unknown', probe: 'GET /rate_limit', auth: 'oauth_pkce', scopes: ['repo', 'workflow'] },

      // Code Generation & Analysis
      opencode: { class: 'O', status: 'unknown', probe: 'opencode --version', notes: 'Headless mode in runner' },

      // Browser Automation Platforms
      clixad: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required', notes: 'Credits via advertiser offers/surveys' },
      freecode: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },
      creonai: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },
      v0: { class: 'W', status: 'unknown', path: 'browser', automation: 'consent_required' },

      // Database & SQL
      ask_schema: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },
      ask2sql: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },
      sql_ai: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },

      // Data Analysis
      spaninsight: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },
      formulai: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },

      // UI/UX Design
      uxmagic: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },
      mosrin_ai: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },
      google_stitch: { class: 'W', status: 'unknown', path: 'browser', automation: 'consent_required' },

      // Image Generation
      leonardo_ai: { class: 'W', status: 'unknown', path: 'browser', automation: 'consent_required', daily_credits: 150 },
      adobe_firefly: { class: 'W', status: 'unknown', path: 'browser', automation: 'consent_required', daily_credits: 25 },
      bing_image_creator: { class: 'W', status: 'unknown', path: 'browser', automation: 'consent_required' },

      // Video & Motion
      google_flow: { class: 'W', status: 'unknown', path: 'browser', automation: 'consent_required', daily_credits: 50 },
      pixverse: { class: 'W', status: 'unknown', path: 'browser', automation: 'consent_required', daily_credits: 30 },

      // 3D
      create3d_io: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },
      mesh_y: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },

      // Voice & Audio
      freetts_ai: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },
      playht: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },
      aikizi: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },

      // License & Security
      fossa: { class: 'W', status: 'unknown', path: 'browser', automation: 'consent_required' },
      robinreach: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },
      voholabs_studio: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },

      // Research
      you_com: { class: 'W', status: 'unknown', path: 'browser', automation: 'consent_required' },
      ai2json: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },

      // Optional Consultants
      soriela: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },
      freetoolr: { class: 'X', status: 'unknown', path: 'browser', automation: 'consent_required' },

      // Core OSS Tools (self-hosted/API)
      scancode: { class: 'O', status: 'unknown', probe: 'scancode --version' },
      fossology: { class: 'O', status: 'unknown', probe: 'fossology --version' },
      semgrep: { class: 'O', status: 'unknown', probe: 'semgrep --version' },
      trivy: { class: 'O', status: 'unknown', probe: 'trivy version' },
      gitleaks: { class: 'O', status: 'unknown', probe: 'gitleaks version' },
      nmap: { class: 'O', status: 'unknown', probe: 'nmap --version' },
      nuclei: { class: 'O', status: 'unknown', probe: 'nuclei -version' },
      testssl_sh: { class: 'O', status: 'unknown', probe: 'testssl.sh --version' },
      zap: { class: 'O', status: 'unknown', probe: 'zap.sh -version' },
      playwright: { class: 'O', status: 'unknown', probe: 'playwright --version' },
      k6: { class: 'O', status: 'unknown', probe: 'k6 version' },
      newman: { class: 'O', status: 'unknown', probe: 'newman --version' },
      blender: { class: 'O', status: 'unknown', probe: 'blender --version' },
      ffmpeg: { class: 'O', status: 'unknown', probe: 'ffmpeg -version' },
      python: { class: 'O', status: 'unknown', probe: 'python --version' },
      rust: { class: 'O', status: 'unknown', probe: 'rustc --version' },
      node: { class: 'O', status: 'unknown', probe: 'node --version' },
      docker: { class: 'O', status: 'unknown', probe: 'docker --version' },
      git: { class: 'O', status: 'unknown', probe: 'git --version' },
      gh_cli: { class: 'O', status: 'unknown', probe: 'gh --version' },
    },
  };

  cachedConfig = config;
  return config;
}

export function getTool(name: string): ToolConfig | undefined {
  return cachedConfig?.tools[name];
}

export function getAllTools(): Record<string, ToolConfig> {
  return cachedConfig?.tools || {};
}

export function updateToolStatus(name: string, status: ToolConfig['status']): void {
  if (cachedConfig?.tools[name]) {
    cachedConfig.tools[name].status = status;
  }
}

export function invalidateCache(): void {
  cachedConfig = null;
}
