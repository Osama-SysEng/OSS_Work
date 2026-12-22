import type {
  ConnectionPlan,
  ConnectionPlanRow,
  ConnectionPlanSkip,
  PlatformConfig,
  PlatformsConfig,
  ProjectSpec,
} from '../types';
import type { ProjectTemplate } from './templates';

/**
 * CTO connection plan, derived from the task graph.
 *
 * Hard rule: a platform with `needs_card: true` is never required and never
 * optional. It appears under `skipped` with the reason, so the user can see
 * exactly what the factory refused and why.
 */

const INTEGRATION_MAP: Array<{ match: RegExp; platform: string }> = [
  { match: /github/i, platform: 'github' },
  { match: /google.?sheets|spreadsheet/i, platform: 'google_sheets' },
  { match: /google.?drive|drive/i, platform: 'google_drive' },
  { match: /supabase/i, platform: 'supabase' },
  { match: /firebase/i, platform: 'firebase' },
  { match: /hugging.?face/i, platform: 'huggingface' },
  { match: /kaggle/i, platform: 'kaggle' },
  { match: /linkedin/i, platform: 'linkedin' },
  { match: /postiz/i, platform: 'postiz' },
];

function platformRow(
  registry: PlatformsConfig,
  platform: string,
  required: boolean,
  reason: string,
  skipped: ConnectionPlanSkip[],
): ConnectionPlanRow | null {
  const config = registry.platforms[platform];

  if (!config) {
    skipped.push({
      platform,
      reason: 'Not present in the free platform registry; the factory will not use it.',
      needs_card: false,
    });
    return null;
  }

  if (config.needs_card || config.status === 'excluded') {
    skipped.push({
      platform,
      reason: config.notes ?? 'Requires a payment card; the factory never pays.',
      needs_card: true,
    });
    return null;
  }

  return {
    platform,
    required,
    reason,
    needs_card: false,
    scopes: config.scopes ?? [],
    free_tier: config.free_tier,
    status: 'not_connected',
    category: config.category,
  };
}

function resolveDeployment(spec: ProjectSpec, template: ProjectTemplate): {
  platform: string | null;
  reason: string;
} {
  const target = spec.deployment_target.toLowerCase();

  if (target.includes('pages')) {
    return { platform: 'cloudflare_pages', reason: 'Static or edge frontend hosting requested in the spec.' };
  }
  if (target.includes('workers')) {
    return { platform: 'cloudflare_workers', reason: 'Edge API hosting requested in the spec.' };
  }
  if (target.includes('render')) {
    return { platform: 'render', reason: 'Render was requested; the free web service sleeps after 15 minutes.' };
  }
  if (target.includes('supabase')) {
    return { platform: 'supabase', reason: 'Hosted database and auth requested in the spec.' };
  }
  if (target.includes('flutter') || target.includes('apk') || target.includes('mobile')) {
    return { platform: null, reason: 'Mobile delivery is an APK and source; no app-store account is used.' };
  }
  if (target.includes('none') || target.includes('local') || target.includes('data')) {
    return { platform: null, reason: 'The deliverable runs locally; no hosting account is needed.' };
  }

  switch (template.id) {
    case 'website':
    case 'webapp':
      return { platform: 'cloudflare_pages', reason: 'Default free frontend hosting for a web deliverable.' };
    case 'api':
      return { platform: 'cloudflare_workers', reason: 'Default free edge hosting for an API deliverable.' };
    case 'flutter':
      return { platform: null, reason: 'Deliver an APK and source; app stores are excluded.' };
    case 'data':
      return { platform: null, reason: 'Data outputs are artifacts; no hosting account is needed.' };
    case 'automation':
      return { platform: null, reason: 'Automation runs in the free GitHub Actions runner.' };
    default:
      return { platform: 'cloudflare_pages', reason: 'Default free static hosting.' };
  }
}

export function buildConnectionPlan(
  projectId: string,
  spec: ProjectSpec,
  template: ProjectTemplate,
  registry: PlatformsConfig,
): ConnectionPlan {
  const rows: ConnectionPlanRow[] = [];
  const skipped: ConnectionPlanSkip[] = [];
  const seen = new Set<string>();

  const add = (platform: string, required: boolean, reason: string): void => {
    if (seen.has(platform)) return;
    const row = platformRow(registry, platform, required, reason, skipped);
    if (row) {
      seen.add(platform);
      rows.push(row);
    }
  };

  // GitHub is the only universal task platform: repository, CI and releases.
  add('github', true, 'Repository, CI runs and releases for every project.');

  // Two model providers are required at the first task (section 2.10).
  add('groq', true, 'Model provider 1 of 2, required before work starts.');
  add('nim', true, 'Model provider 2 of 2, required before work starts.');

  // Deployment target from the spec, with a card-free fallback.
  const deployment = resolveDeployment(spec, template);
  if (deployment.platform) {
    add(deployment.platform, true, deployment.reason);
  } else {
    skipped.push({
      platform: 'app_store',
      reason: deployment.reason,
      needs_card: false,
    });
  }

  const requestedTarget = spec.deployment_target.toLowerCase();
  if (/app store|play store|app store connect|apple developer|google play/.test(requestedTarget)) {
    skipped.push({
      platform: 'app_store',
      reason: 'App-store distribution needs a paid developer account; deliver an APK and source instead.',
      needs_card: true,
    });
  }
  if (requestedTarget.includes('koyeb')) {
    skipped.push({
      platform: 'koyeb',
      reason: 'Koyeb free instances need card verification; Cloudflare is used instead.',
      needs_card: true,
    });
  }

  // A website with a backend also needs edge hosting for the API.
  if (template.id === 'website' || template.id === 'webapp') {
    add('cloudflare_workers', false, 'Optional API hosting when the backend is deployed separately.');
  }

  // Hosted database is optional: the default template runs SQLite locally.
  if (template.teams.some((team) => team.team === 'database')) {
    add('neon', false, 'Optional managed Postgres if SQLite is not enough.');
  }

  // Integration requests from the spec.
  for (const integration of spec.integrations) {
    const match = INTEGRATION_MAP.find((entry) => entry.match.test(integration));
    if (match) {
      add(match.platform, false, `Requested integration: ${integration}.`);
    } else if (integration.trim() && integration.toLowerCase() !== 'none') {
      const generic = /^(integrate|integration|api|mentioned.*|unspecified|unknown|other)$/i.test(integration.trim());
      const name = generic
        ? 'custom_integration'
        : integration.trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_');
      skipped.push({
        platform: name,
        reason: generic
          ? 'The brief mentions an integration without naming it; the Connect window asks for it after Gate A.'
          : 'No free API in the registry; record it as a manual or browser-path integration after consent.',
        needs_card: false,
      });
    }
  }

  // Data sources.
  if (template.id === 'data' || spec.data_sources.some((source) => /csv|xlsx|dataset|spreadsheet/i.test(source))) {
    add('kaggle', false, 'Optional dataset source for the data pipeline.');
    add('google_sheets', false, 'Optional spreadsheet source.');
  }

  // Release package.
  if (template.id === 'website' || template.id === 'webapp' || template.id === 'api' || template.id === 'flutter') {
    add('linkedin', false, 'Optional release package; publishing waits for Gate B.');
  }

  // Everything the registry marks as card-gated is shown as skipped.
  for (const [platform, config] of Object.entries(registry.platforms)) {
    if (!config.needs_card && config.status !== 'excluded') continue;
    if (seen.has(platform)) continue;
    if (skipped.some((entry) => entry.platform === platform)) continue;
    skipped.push({ platform, reason: config.notes ?? 'Requires a payment card.', needs_card: true });
  }

  // Final guard: no card platform may appear as required or optional.
  const safeRows = rows.filter((row) => {
    const config: PlatformConfig | undefined = registry.platforms[row.platform];
    return config ? !config.needs_card && config.status !== 'excluded' : false;
  });

  return {
    project_id: projectId,
    platforms: safeRows,
    skipped,
    created_at: new Date().toISOString(),
  };
}
