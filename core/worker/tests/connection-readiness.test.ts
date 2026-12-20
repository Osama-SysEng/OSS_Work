import { describe, expect, it } from 'vitest';
import type { Connection, ProjectPlan } from '../src/types';
import { activeConnectedPlatforms, unresolvedRequiredConnections } from '../src/planning/connection-readiness';

function planWith(statuses: Array<{ platform: string; required: boolean; status: string }>): ProjectPlan {
  return {
    connection_plan: {
      project_id: 'project-1',
      created_at: new Date(0).toISOString(),
      platforms: statuses.map((row) => ({
        ...row,
        needs_card: false,
        reason: 'test',
        scopes: [],
        free_tier: 'free',
      })),
    },
  } as ProjectPlan;
}

describe('required connection readiness', () => {
  it('excludes expired connections from the active platform set', () => {
    expect(activeConnectedPlatforms([
      { id: 'github-1', account_id: 'account-1', platform: 'github', method: 'oauth_pkce', scopes: [], status: 'connected', expires_at: '2030-01-01T00:00:00.000Z', created_at: '' },
      { id: 'groq-1', account_id: 'account-1', platform: 'groq', method: 'api_key', scopes: [], status: 'connected', expires_at: '2020-01-01T00:00:00.000Z', created_at: '' },
    ] satisfies Connection[], Date.parse('2025-01-01T00:00:00.000Z')))
      .toEqual(new Set(['github']));
  });

  it('blocks required connections until they are connected or explicitly skipped', () => {
    expect(unresolvedRequiredConnections(planWith([
      { platform: 'github', required: true, status: 'connected' },
      { platform: 'groq', required: true, status: 'not_connected' },
      { platform: 'nim', required: true, status: 'skipped' },
    ]))).toEqual(['groq']);
  });

  it('does not block on optional connections', () => {
    expect(unresolvedRequiredConnections(planWith([
      { platform: 'github', required: true, status: 'connected' },
      { platform: 'cloudflare_pages', required: false, status: 'not_connected' },
    ]))).toEqual([]);
  });

  it('rechecks persisted connected rows against the current account connections', () => {
    const plan = planWith([
      { platform: 'github', required: true, status: 'connected' },
      { platform: 'groq', required: true, status: 'connected' },
      { platform: 'nim', required: true, status: 'skipped' },
    ]);
    expect(unresolvedRequiredConnections(plan, new Set(['github']))).toEqual(['groq']);
    expect(unresolvedRequiredConnections(plan, new Set(['github', 'groq']))).toEqual([]);
  });
});
