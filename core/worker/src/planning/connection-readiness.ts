import type { Connection, ProjectPlan } from '../types';

/** Return only connections that are connected and have not expired. */
export function activeConnectedPlatforms(connections: Connection[], now = Date.now()): Set<string> {
  return new Set(connections.filter((connection) =>
    connection.status === 'connected' &&
    (!connection.expires_at || Date.parse(connection.expires_at) > now),
  ).map((connection) => connection.platform));
}

/** Required connection rows must be connected or explicitly skipped by the user. */
export function unresolvedRequiredConnections(
  plan: ProjectPlan,
  connectedPlatforms?: ReadonlySet<string>,
): string[] {
  return plan.connection_plan.platforms
    .filter((row) => row.required && row.status !== 'skipped' && (
      row.status !== 'connected' || (connectedPlatforms !== undefined && !connectedPlatforms.has(row.platform))
    ))
    .map((row) => row.platform);
}
