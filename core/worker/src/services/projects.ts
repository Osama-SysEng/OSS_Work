import type { Env } from '../env';
import type { Project, ProjectSpec } from '../types';

const WORKFLOW_TTL = 86400 * 30;

/**
 * Creates a project row, its spec version and its Durable Object.
 * Shared by the direct project route and the intake route.
 */
export async function createProjectRecord(
  env: Env,
  accountId: string,
  spec: ProjectSpec,
): Promise<Project> {
  const projectId = spec.id && spec.id !== '' ? spec.id : crypto.randomUUID();

  const project: Project = {
    id: projectId,
    account_id: accountId,
    session_id: spec.id || crypto.randomUUID(),
    type: spec.type,
    state: 'intake',
    spec_version: 1,
    confidential: spec.confidential || false,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  await env.DB.prepare(`
    INSERT INTO projects (id, account_id, session_id, type, state, spec_version, confidential, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    project.id,
    project.account_id,
    project.session_id,
    project.type,
    project.state,
    project.spec_version,
    project.confidential ? 1 : 0,
    project.created_at,
    project.updated_at,
  ).run();

  await env.DB.prepare(`
    INSERT INTO specs (project_id, spec_json, version, created_at)
    VALUES (?, ?, ?, ?)
  `).bind(
    projectId,
    JSON.stringify(spec),
    1,
    new Date().toISOString(),
  ).run();

  const projectDO = env.PROJECT_DO.idFromName(projectId);
  const projectStub = env.PROJECT_DO.get(projectDO);
  await projectStub.initialize(project, spec);

  return project;
}

/**
 * Starts the Cloudflare Workflow for a project and remembers its instance id.
 * The workflow pauses at Gate A/Gate B/connect steps as needed.
 */
export async function startProjectWorkflow(
  env: Env,
  project: Project,
  spec: ProjectSpec,
): Promise<string | null> {
  const binding = env.PROJECT_WORKFLOW;
  if (!binding || typeof binding.create !== 'function') return null;

  const instance = await binding.create({
    params: {
      projectId: project.id,
      accountId: project.account_id,
      spec,
    },
  });

  const instanceId = String(instance.id ?? '');
  if (instanceId) {
    await env.CACHE_KV.put(`workflow:project:${project.id}`, instanceId, {
      expirationTtl: WORKFLOW_TTL,
    });
  }
  return instanceId || null;
}

export async function getProjectWorkflowId(env: Env, projectId: string): Promise<string | null> {
  return env.CACHE_KV.get(`workflow:project:${projectId}`);
}

/** Sends an event to a running workflow instance (Gate approvals, connections). */
export async function sendWorkflowEvent(
  env: Env,
  projectId: string,
  type: string,
  payload: unknown,
): Promise<boolean> {
  const binding = env.PROJECT_WORKFLOW;
  if (!binding || typeof binding.get !== 'function') return false;

  const instanceId = await getProjectWorkflowId(env, projectId);
  if (!instanceId) return false;

  try {
    const instance = await binding.get(instanceId);
    await instance.sendEvent({ type, payload });
    return true;
  } catch {
    return false;
  }
}
