import type { Env } from '../env';
import type { PlanTask, ProjectPlan, Task } from '../types';

export interface PlanningArtifact {
  path: string;
  content: string;
  contentType: string;
}

const JSON_TYPE = 'application/json; charset=utf-8';
const TEXT_TYPE = 'text/plain; charset=utf-8';

export function planArtifacts(plan: ProjectPlan): PlanningArtifact[] {
  const contract = plan.contracts;
  const artifacts: PlanningArtifact[] = [
    { path: 'planning/similar.json', content: JSON.stringify(plan.research, null, 2), contentType: JSON_TYPE },
    { path: 'planning/license-verdicts.json', content: JSON.stringify(plan.licenses, null, 2), contentType: JSON_TYPE },
    {
      path: 'planning/tasks.json',
      content: JSON.stringify(
        {
          project_id: plan.project_id,
          tasks: plan.tasks,
          active_teams: plan.active_teams,
          skipped_teams: plan.skipped_teams,
          eta_hours: plan.eta_hours,
          critical_path: plan.critical_path,
        },
        null,
        2,
      ),
      contentType: JSON_TYPE,
    },
    { path: 'planning/connection-plan.json', content: JSON.stringify(plan.connection_plan, null, 2), contentType: JSON_TYPE },
    { path: 'contracts/spec.md', content: contract.spec_md, contentType: 'text/markdown; charset=utf-8' },
    { path: 'contracts/architecture.md', content: contract.architecture_md, contentType: 'text/markdown; charset=utf-8' },
    { path: 'contracts/openapi.yaml', content: contract.openapi_yaml, contentType: 'application/yaml; charset=utf-8' },
    { path: 'contracts/schema.sql', content: contract.schema_sql, contentType: 'application/sql; charset=utf-8' },
    { path: 'contracts/tokens.json', content: JSON.stringify(contract.tokens_json, null, 2), contentType: JSON_TYPE },
    { path: 'contracts/env.example', content: contract.env_example, contentType: TEXT_TYPE },
    {
      path: 'contracts/acceptance-tests.json',
      content: JSON.stringify(
        plan.tasks.flatMap((task) => task.acceptance_tests.map((test) => ({ ...test, task_id: task.id }))),
        null,
        2,
      ),
      contentType: JSON_TYPE,
    },
  ];

  for (const [path, content] of Object.entries(contract.files ?? {})) {
    artifacts.push({
      path,
      content,
      contentType: path.endsWith('.json') ? JSON_TYPE : TEXT_TYPE,
    });
  }

  return artifacts;
}

async function sha256(content: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export interface PersistedArtifact {
  path: string;
  key: string;
  sha256: string;
  bytes: number;
}

/**
 * Writes every planning artifact to R2 and records its hash in D1.
 * Evidence first: nothing downstream may claim a file exists without a row.
 */
export async function persistPlanArtifacts(
  env: Env,
  plan: ProjectPlan,
): Promise<PersistedArtifact[]> {
  const artifacts = planArtifacts(plan);
  const persisted: PersistedArtifact[] = [];

  for (const artifact of artifacts) {
    const key = `projects/${plan.project_id}/${artifact.path}`;
    const hash = await sha256(artifact.content);

    await env.ARTIFACTS_BUCKET.put(key, artifact.content, {
      httpMetadata: { contentType: artifact.contentType },
      customMetadata: { sha256: hash, project_id: plan.project_id },
    });

    await env.DB.prepare(`
      INSERT OR REPLACE INTO artifacts (id, project_id, kind, url, sha256, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind(
      `${plan.project_id}:${artifact.path}`,
      plan.project_id,
      artifact.path,
      `r2://oss-work-artifacts/${key}`,
      hash,
      new Date().toISOString(),
    ).run();

    persisted.push({ path: artifact.path, key, sha256: hash, bytes: artifact.content.length });
  }

  return persisted;
}

/** Mirrors the task graph into D1 so queries never depend on the DO alone. */
export async function persistPlanTasks(env: Env, plan: ProjectPlan): Promise<void> {
  await env.DB.prepare(`
    INSERT OR REPLACE INTO project_plans (project_id, plan_json, eta_hours, created_at)
    VALUES (?, ?, ?, ?)
  `).bind(
    plan.project_id,
    JSON.stringify(plan),
    plan.eta_hours,
    new Date().toISOString(),
  ).run();

  for (const row of plan.connection_plan.platforms) {
    await env.DB.prepare(`
      INSERT OR REPLACE INTO connection_plans (id, project_id, platform, required, reason, needs_card, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      `${plan.project_id}:${row.platform}`,
      plan.project_id,
      row.platform,
      row.required ? 1 : 0,
      row.reason,
      row.needs_card ? 1 : 0,
      row.status,
      new Date().toISOString(),
    ).run();
  }

  for (const task of plan.tasks) {
    await env.DB.prepare(`
      INSERT OR REPLACE INTO tasks (id, project_id, team, owner_state, loops, vendor_ids, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(
      task.id,
      plan.project_id,
      task.team,
      'queued',
      0,
      JSON.stringify([]),
      new Date().toISOString(),
    ).run();
  }
}

export function toRuntimeTasks(plan: ProjectPlan): Task[] {
  return plan.tasks.map((task: PlanTask) => ({
    id: task.id,
    project_id: plan.project_id,
    team: task.team,
    owner_state: 'queued',
    loops: 0,
    vendor_ids: [],
    acceptance_tests: task.acceptance_tests,
    dependencies: task.dependencies,
    created_at: new Date().toISOString(),
  }));
}
