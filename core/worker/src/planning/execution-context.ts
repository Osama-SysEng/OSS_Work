import type { Env } from '../env';
import type { Connection, ProjectPlan } from '../types';
import { activeConnectedPlatforms } from './connection-readiness';

export interface SafeExecutionContext {
  project_id: string;
  task_type: string;
  platforms: Array<{
    platform: string;
    required: boolean;
    status: 'connected' | 'skipped' | 'missing' | 'expired';
    execution_path: 'api' | 'consented_browser' | 'manual_handoff' | 'unavailable';
    scopes: string[];
    reason?: string;
  }>;
  selected_fallbacks: string[];
  missing_capabilities: string[];
}

/** Build runner-safe capability metadata. Provider credentials never leave the account DO. */
export async function buildSafeExecutionContext(
  env: Env,
  projectId: string,
  taskType: string,
): Promise<SafeExecutionContext> {
  const project = await env.DB.prepare('SELECT account_id FROM projects WHERE id = ?')
    .bind(projectId)
    .first<{ account_id: string }>();
  if (!project?.account_id) throw new Error(`Project ${projectId} has no account owner`);

  const projectStub = env.PROJECT_DO.get(env.PROJECT_DO.idFromName(projectId));
  const plan = await projectStub.getPlan() as ProjectPlan | null;
  if (!plan) throw new Error(`Project ${projectId} has no frozen plan`);

  const accountStub = env.ACCOUNT_DO.get(env.ACCOUNT_DO.idFromName(project.account_id));
  const connections = await accountStub.getConnections(project.account_id) as Connection[];
  const byPlatform = new Map(connections.map((connection) => [connection.platform, connection]));
  const activePlatforms = activeConnectedPlatforms(connections);

  const platforms = plan.connection_plan.platforms.map((row) => {
    const connection = byPlatform.get(row.platform);
    const live = activePlatforms.has(row.platform);

    if (row.status === 'skipped') {
      return {
        platform: row.platform,
        required: row.required,
        status: 'skipped' as const,
        execution_path: 'unavailable' as const,
        scopes: [],
        reason: 'User selected the recorded fallback for this platform.',
      };
    }

    if (!live || !connection) {
      const expired = connection?.status === 'expired' || Boolean(
        connection?.expires_at && Date.parse(connection.expires_at) <= Date.now(),
      );
      return {
        platform: row.platform,
        required: row.required,
        status: expired ? ('expired' as const) : ('missing' as const),
        execution_path: 'unavailable' as const,
        scopes: [],
        reason: expired ? 'Connection has expired.' : 'No active account connection is available.',
      };
    }

    const executionPath = connection.method === 'browser_session'
      ? 'consented_browser' as const
      : connection.method === 'manual'
        ? 'manual_handoff' as const
        : 'api' as const;
    return {
      platform: row.platform,
      required: row.required,
      status: 'connected' as const,
      execution_path: executionPath,
      scopes: [...connection.scopes],
    };
  });

  const missing_capabilities = platforms
    .filter((platform) => platform.required && platform.status !== 'connected' && platform.status !== 'skipped')
    .map((platform) => `${platform.platform}: ${platform.reason}`);

  const selected_fallbacks = platforms
    .filter((platform) => platform.status === 'skipped')
    .map((platform) => platform.platform);

  return {
    project_id: projectId,
    task_type: taskType,
    platforms,
    selected_fallbacks,
    missing_capabilities,
  };
}
