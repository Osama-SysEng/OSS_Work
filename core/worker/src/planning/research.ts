import type { ProjectSpec, ResearchCandidate, ResearchReport } from '../types';
import { catalogueFor, researchQuery } from './catalog';

/**
 * REA (reverse engineering) stage.
 *
 * Chooses 3 to 5 candidates from the reviewed catalogue and returns them with
 * explicit confidence tags. The returned report never claims a live search:
 * `source` is `curated_catalog` and `notes` states that link/license
 * verification runs in the runner job before reuse.
 */
export function researchProject(projectId: string, spec: ProjectSpec): ResearchReport {
  const pool = catalogueFor(spec);
  const candidates: ResearchCandidate[] = pool.slice(0, 5);

  const notes = [
    'Source: reviewed open-source catalogue; no live web search was performed in the Worker.',
    'Links and licenses are observed values from the catalogue and are re-verified in the runner job.',
    'Qualitative strengths and gaps are inferred and marked as such in claims.features.',
    'Reuse is allowed only for permissive licenses; otherwise the project is learn-only.',
  ];

  return {
    project_id: projectId,
    query: researchQuery(spec),
    source: 'curated_catalog',
    candidates,
    notes,
    created_at: new Date().toISOString(),
  };
}
