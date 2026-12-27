import type { ModelTier } from '../types';

/**
 * OS_V1 is the single provider name the product exposes.
 *
 * Underneath it are three lanes, each with its own ordered chain of gateways and
 * providers: chat, work (build/extend/clean) and companies (sites, tools and
 * platform integrations). A lane is served by the first connected provider in
 * its chain, so the person connects one thing and the factory routes the work.
 */

export type OsLane = 'chat' | 'work' | 'company';

export interface OsLaneConfig {
  id: OsLane;
  tier: ModelTier;
  /** Ordered chain: the first provider with a usable key serves the lane. */
  providers: string[];
}

export const OS_V1_ID = 'os_v1';
export const OS_V1_NAME = 'OS_V1';

export const OS_V1_LANES: Record<OsLane, OsLaneConfig> = {
  chat: {
    id: 'chat',
    tier: 'fast',
    providers: [
      'freellmapi',
      'omniroute',
      'sensenova',
      'deepseek',
      'gemini_flash',
      'groq',
      'openrouter_free',
      'nim',
      'cloudflare',
    ],
  },
  work: {
    id: 'work',
    tier: 'coder',
    providers: [
      'omniroute',
      'freellmapi',
      'deepseek',
      'sensenova',
      'nim',
      'groq',
      'opencode_zen',
      'cloudflare',
      'openrouter_free',
    ],
  },
  company: {
    id: 'company',
    tier: 'reasoning',
    providers: [
      'omniroute',
      'freellmapi',
      'gemini_flash',
      'sensenova',
      'deepseek',
      'moonshot',
      'nim',
      'groq',
      'openrouter_free',
    ],
  },
};

/** Maps a task to its lane. Everything that builds or changes code is `work`. */
export function laneForTask(taskType: string): OsLane {
  if (taskType === 'chat') return 'chat';
  if (taskType === 'company' || taskType === 'companies' || taskType === 'research') return 'company';
  return 'work';
}
