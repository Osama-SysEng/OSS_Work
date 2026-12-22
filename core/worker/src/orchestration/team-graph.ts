import type { AcceptanceTest, TeamGraph, TaskType } from '../types';
import { TEAM_GRAPHS as GENERATED, TEAM_IDS } from './team-graphs.generated';

/**
 * Declarative team graphs for the build triads.
 *
 * The graphs live as YAML in core/teams and are compiled into
 * ./team-graphs.generated.ts. This module adds the selection rules on top:
 * which graphs a project activates, and the ownership guarantee that keeps
 * two teams from writing the same path.
 *
 * Ownership is disjoint by construction: a merge conflict between teams is a
 * planning bug, not a surprise at integration time.
 */

/** The API template reuses the backend graph under a different name. */
const TEAM_ALIASES: Record<string, string> = {
  api: 'backend',
};

/** Teams that cannot run on this host; the reason is recorded, not hidden. */
export function blockedTeams(graphs: TeamGraph[] = Object.values(GENERATED)): TeamGraph[] {
  return graphs.filter((graph) => graph.blocked_reason !== '');
}

/** Teams that can actually run here, given the graphs the plan selected. */
export function runnableTeams(graphs: TeamGraph[]): TeamGraph[] {
  return graphs.filter((graph) => graph.blocked_reason === '');
}

/** Every team that declares a given task type. */
export function teamsForTaskType(taskType: TaskType): TeamGraph[] {
  return Object.values(GENERATED).filter((graph) => graph.task_types.includes(taskType));
}

export function getTeamGraph(id: string): TeamGraph | null {
  const resolved = TEAM_ALIASES[id] ?? id;
  return GENERATED[resolved] ?? null;
}

/** Normalizes `apps/api/src/**` to `apps/api/src/` for overlap checks. */
function ownershipPrefix(pattern: string): string {
  return pattern.replace(/\/\*\*$/, '/').replace(/\*+$/, '');
}

export function pathsOverlap(a: string, b: string): boolean {
  const left = ownershipPrefix(a);
  const right = ownershipPrefix(b);
  if (left === right) return true;
  return left.startsWith(right) || right.startsWith(left);
}

/** Returns a list of ownership collisions, empty when the graphs are safe. */
export function findOwnershipConflicts(graphs: TeamGraph[]): string[] {
  const conflicts: string[] = [];
  for (let i = 0; i < graphs.length; i += 1) {
    for (let j = i + 1; j < graphs.length; j += 1) {
      const first = graphs[i];
      const second = graphs[j];
      if (!first || !second) continue;
      for (const left of first.owns) {
        for (const right of second.owns) {
          if (pathsOverlap(left, right)) {
            conflicts.push(`${first.id}:${left} overlaps ${second.id}:${right}`);
          }
        }
      }
    }
  }
  return conflicts;
}

/**
 * Selects the graphs for the teams a project actually activated.
 *
 * Unknown team names are ignored rather than guessed, so a plan that names a
 * team with no graph cannot silently invent one. Integration is always present
 * because it owns the merge and the CI wiring.
 */
export function buildTeamGraphs(activeTeams: string[]): TeamGraph[] {
  const wanted = new Set<string>();
  for (const team of activeTeams) {
    const resolved = TEAM_ALIASES[team] ?? team;
    if (GENERATED[resolved]) wanted.add(resolved);
  }
  // Integration comes last so a merge depends on every team it merges.
  wanted.add('integration');

  const graphs = [...wanted]
    .map((id) => GENERATED[id])
    .filter((graph): graph is TeamGraph => Boolean(graph));

  const conflicts = findOwnershipConflicts(graphs);
  if (conflicts.length > 0) {
    throw new Error(`Team ownership conflict: ${conflicts.join('; ')}`);
  }

  return graphs;
}

export function acceptanceTestsFor(graph: TeamGraph): AcceptanceTest[] {
  return graph.acceptance_tests;
}

export { GENERATED as TEAM_GRAPHS, TEAM_IDS };
