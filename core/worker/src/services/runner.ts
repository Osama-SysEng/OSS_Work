import type { Env } from '../env';

export interface RunnerJob {
  type: 'runner_job';
  taskType: string;
  projectId?: string;
  payload?: Record<string, unknown>;
}

export interface RunnerDispatchResult {
  dispatched: boolean;
  reason: string;
  job: RunnerJob;
}

/**
 * Hands a job to the free GitHub Actions runner.
 *
 * The Worker only dispatches when a GitHub token is configured. Without one it
 * records an honest `runner_queued` state instead of pretending the job ran.
 * No provider secret is ever sent to the runner; the workflow uses the
 * repository-scoped token that GitHub already provides.
 */
export async function dispatchRunnerJob(env: Env, job: RunnerJob): Promise<RunnerDispatchResult> {
  const token = env.GITHUB_ACTIONS_TOKEN;
  const repo = env.GITHUB_REPO;
  const workflow = env.GITHUB_WORKFLOW_FILE || 'build.yml';

  if (!token || !repo) {
    await recordRunnerEvent(env, job, {
      state: 'queued',
      reason: 'no_github_token',
      detail: 'Connect a GitHub account or set GITHUB_ACTIONS_TOKEN and GITHUB_REPO to dispatch runner jobs.',
    });
    return { dispatched: false, reason: 'no_github_token', job };
  }

  const response = await fetch(
    `https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'oss-work-core',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ref: env.GITHUB_DEFAULT_BRANCH || 'main',
        inputs: {
          project_id: job.projectId ?? 'unknown',
          task_id: String(job.payload?.taskId ?? job.taskType),
          team: job.taskType,
          contracts: JSON.stringify(job.payload ?? {}),
        },
      }),
    },
  );

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    await recordRunnerEvent(env, job, {
      state: 'dispatch_failed',
      reason: `github_${response.status}`,
      detail: body.slice(0, 500),
    });
    return { dispatched: false, reason: `github_${response.status}`, job };
  }

  await recordRunnerEvent(env, job, { state: 'dispatched', reason: 'github_actions' });
  return { dispatched: true, reason: 'github_actions', job };
}

async function recordRunnerEvent(
  env: Env,
  job: RunnerJob,
  detail: Record<string, unknown>,
): Promise<void> {
  if (!job.projectId) return;

  const id = env.PROJECT_DO.idFromName(job.projectId);
  const stub = env.PROJECT_DO.get(id);
  try {
    await stub.appendEvent({
      type: 'runner_job',
      task_type: job.taskType,
      ...detail,
    });
  } catch {
    // The project may not exist yet; the queue message is still acked so it
    // does not loop forever on a permanent condition.
  }
}
