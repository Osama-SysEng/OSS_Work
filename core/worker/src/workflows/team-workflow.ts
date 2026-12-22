import { WorkflowEntrypoint, type WorkflowStep, type WorkflowEvent } from 'cloudflare:workers';
import type { Env } from '../env.ts';
import type { ProjectPlan, TriadRun, TeamWorkflowParams } from '../types';

/**
 * Drives one team triad: specialist draft, engineer rework, reviewer verdict.
 *
 * The workflow never decides quality itself. It dispatches work, waits for the
 * core's evidence review (which applies the merge-ready checklist), and either
 * stops on approval or sends the task back. Two failed send-backs escalate to
 * the CTO instead of looping forever.
 */
export class TeamWorkflow extends WorkflowEntrypoint<Env, TeamWorkflowParams> {
  override async run(
    event: Readonly<WorkflowEvent<TeamWorkflowParams>>,
    step: WorkflowStep,
  ): Promise<void> {
    const { projectId, team, taskId } = event.payload;
    const stub = this.env.PROJECT_DO.get(this.env.PROJECT_DO.idFromName(projectId));
    const evidenceEvent = `team:evidence:${projectId}:${team}`;

    const branch = await step.do('validate_team', async () => {
      const plan = (await stub.getPlan()) as ProjectPlan | null;
      if (!plan) throw new Error('TeamWorkflow started without a frozen plan');

      const task = plan.tasks.find((entry) => entry.id === taskId);
      if (!task) throw new Error(`Task ${taskId} is not in the frozen plan`);
      if (task.team !== team && !(team === 'backend' && task.team === 'api')) {
        throw new Error(`Task ${taskId} belongs to ${task.team}, not ${team}`);
      }

      await stub.appendEvent({ type: 'triad_started', team, task_id: taskId });
      return `team/${team}`;
    });

    await step.do('dispatch_specialist', async () => {
      await this.env.TASK_QUEUE.send({
        type: 'runner_job',
        taskType: `team:${team}:specialist`,
        projectId,
        payload: { projectId, team, taskId, role: 'specialist', branch },
      });
      return { dispatched: true };
    });

    let final = { state: 'queued', passed: false, blockers: [] as string[] };

    for (let attempt = 0; attempt <= 2; attempt += 1) {
      try {
        await step.waitForEvent(`team_evidence_${attempt}`, {
          type: evidenceEvent,
          timeout: '72 hours',
        });
      } catch (error) {
        await step.do(`evidence_timeout_${attempt}`, async () => {
          await stub.appendEvent({
            type: 'triad_timeout',
            team,
            attempt,
            message: error instanceof Error ? error.message : 'evidence timeout',
          });
          return { timed_out: true };
        });
        final = { state: 'escalated', passed: false, blockers: ['No evidence envelope arrived before the timeout'] };
        break;
      }

      const review = await step.do(`review_${attempt}`, async () => {
        const run = (await stub.getTriadRun(team)) as TriadRun | null;
        if (!run || !run.merge_ready) {
          throw new Error('Evidence arrived without a merge-ready report');
        }
        return {
          state: run.state,
          passed: run.merge_ready.passed,
          blockers: run.merge_ready.blockers,
        };
      });

      final = review;
      if (review.passed || review.state === 'escalated' || review.state === 'approved') break;

      if (attempt < 2) {
        await step.do(`dispatch_rework_${attempt}`, async () => {
          await this.env.TASK_QUEUE.send({
            type: 'runner_job',
            taskType: `team:${team}:engineer`,
            projectId,
            payload: {
              projectId,
              team,
              taskId,
              role: 'engineer',
              branch,
              blockers: review.blockers,
            },
          });
          return { dispatched: true };
        });
      }
    }

    await step.do('finalize_team', async () => {
      const run = (await stub.getTriadRun(team)) as TriadRun | null;
      const passed = Boolean(run?.merge_ready?.passed);
      await stub.appendEvent({
        type: passed ? 'triad_approved' : 'triad_escalated',
        team,
        state: run?.state ?? final.state,
        send_backs: run?.send_backs ?? 0,
        blockers: run?.merge_ready?.blockers ?? final.blockers,
      });
      return { passed, state: run?.state ?? final.state };
    });
  }
}
