import { WorkflowEntrypoint, type WorkflowStep, type WorkflowEvent } from 'cloudflare:workers';
import type { Env } from '../env.ts';
import type { ProjectWorkflowParams, ProjectSpec } from '../types';
import { scoreSpec } from '../intake/scorer';
import { loadPlatformsConfig } from '../config/platforms';
import { researchProject } from '../planning/research';
import { classifyLicenses } from '../planning/licensing';
import { planProject } from '../planning/planner';
import {
  persistPlanArtifacts,
  persistPlanTasks,
  toRuntimeTasks,
} from '../services/artifacts';

/**
 * Cloudflare Workflows entrypoint for the P0..P12 project pipeline.
 *
 * Durable checkpointing is provided by `step.do`, while the three human gates
 * (Gate A, Gate B and the connect step) are modelled as `step.waitForEvent`
 * so a project can pause for days without consuming CPU time.
 */
export class ProjectWorkflow extends WorkflowEntrypoint<Env, ProjectWorkflowParams> {
  override async run(
    event: Readonly<WorkflowEvent<ProjectWorkflowParams>>,
    step: WorkflowStep,
  ): Promise<void> {
    const { projectId, accountId, spec } = event.payload;

    const projectDO = this.env.PROJECT_DO.idFromName(projectId);
    const projectStub = this.env.PROJECT_DO.get(projectDO);

    // P0: Intake - score completeness and ask up to 3 questions if needed.
    const needsGateA = await step.do('P0_intake', async () => {
      await projectStub.updateState({ stage: 'P0', status: 'running' });
      const score = scoreSpec(spec).score;
      if (score < 85) {
        const questions = scoreSpec(spec, 0).questions;
        await projectStub.appendEvent({
          type: 'questions',
          score,
          questions,
        });
        return true;
      }
      await projectStub.setContracts({ spec_md: JSON.stringify(spec) });
      return false;
    });

    // Gate A: explicit human approval of the frozen spec.
    if (needsGateA) {
      const approval = await step.waitForEvent('gate_A_approval', {
        type: 'gate:A',
        timeout: '24 hours',
      });
      if ((approval.payload as { decision?: string } | undefined)?.decision === 'cancel') {
        throw new Error('Project cancelled at Gate A');
      }
      await step.do('P0_freeze_spec', async () => {
        await projectStub.setContracts({ spec_md: JSON.stringify(spec) });
        await projectStub.updateState({ stage: 'P0', status: 'running' });
      });
    }

    // P1: Dispatch - create the job record.
    await step.do('P1_dispatch', async () => {
      await projectStub.updateState({ stage: 'P1', status: 'running' });
      await projectStub.completeStage('P1');
    });

    // P2: Research and licensing - REA + License teams.
    await step.do('P2_research', async () => {
      await projectStub.updateState({ stage: 'P2', status: 'running' });
      const research = researchProject(projectId, spec);
      const licenses = classifyLicenses(research);

      await projectStub.setResearch(research);
      await projectStub.setLicenses(licenses);
      await projectStub.completeStage('P2');
    });

    // P3: Planning - CTO + Architecture freeze contracts and the task graph.
    await step.do('P3_planning', async () => {
      await projectStub.updateState({ stage: 'P3', status: 'running' });

      const research = (await projectStub.getResearch()) ?? researchProject(projectId, spec);
      const licenses = (await projectStub.getLicenses()) ?? classifyLicenses(research);
      const registry = await loadPlatformsConfig();

      // M9 (brief 8.10): retrieve similar past projects so recurring task
      // types start from proven plans.
      const { d1KnowledgeStore } = await import('../services/knowledge');
      const knowledge = await d1KnowledgeStore(this.env.DB).listForAccount(accountId);

      const plan = planProject({ projectId, spec, research, licenses, registry, knowledge });

      await persistPlanArtifacts(this.env, plan);
      await persistPlanTasks(this.env, plan);
      await projectStub.setPlan(plan);
      await projectStub.setTasks(toRuntimeTasks(plan));
      await this.env.DB.prepare('UPDATE projects SET state = ?, updated_at = ? WHERE id = ?')
        .bind('connections', new Date().toISOString(), projectId)
        .run();
      await projectStub.completeStage('P3');
      await projectStub.appendEvent({
        type: 'connection_plan_ready',
        platforms: plan.connection_plan.platforms.length,
        skipped: plan.connection_plan.skipped?.length ?? 0,
        requires: plan.connection_plan.platforms.filter((row) => row.required).map((row) => row.platform),
      });
    });

    // Connect step: wait for required connections to become green, or for the
    // user to choose a fallback for every required row.
    await step.waitForEvent('connections_ready', {
      type: `connections:ready:${projectId}`,
      timeout: '7 days',
    });

    // P4: Build - run the frontend, backend and database triads. Integration
    // begins only after every team's merge-ready report is approved.
    await step.do('P4_enqueue', async () => {
      await projectStub.updateState({ stage: 'P4', status: 'running' });
      const plan = await projectStub.getPlan() as import('../types').ProjectPlan | null;
      if (!plan) throw new Error('No frozen plan at P4');

      const { buildTeamGraphs } = await import('../orchestration/team-graph');
      const { findTeamTask, seedTeamRuns } = await import('../services/triads');
      const { startTeamWorkflow } = await import('../services/team-workflows');

      const graphs = buildTeamGraphs(plan.active_teams).filter((graph) => graph.id !== 'integration');
      await seedTeamRuns(this.env, projectId, plan);

      const started: string[] = [];
      for (const graph of graphs) {
        const task = findTeamTask(plan, graph.id);
        if (!task) continue;
        const instanceId = await startTeamWorkflow(this.env, projectId, graph.id, task.id);
        if (!instanceId) {
          // Distinguish "governor queued it" from "binding missing": the
          // governor case is normal under load and drains automatically.
          const { listQueuedTeams } = await import('../services/governor');
          const queued = await listQueuedTeams(this.env);
          const isQueued = queued.some((entry) => entry.projectId === projectId && entry.team === graph.id);
          await projectStub.appendEvent({
            type: isQueued ? 'team_workflow_queued' : 'team_workflow_unavailable',
            team: graph.id,
            message: isQueued
              ? 'Resource governor at its concurrency cap; the team is queued durably and a periodic drain starts it when a slot frees.'
              : 'TEAM_WORKFLOW binding is missing; the team stays queued.',
          });
          continue;
        }
        started.push(graph.id);
      }

      await projectStub.appendEvent({ type: 'triads_dispatched', teams: started });
      return { teams: started };
    });

    // A runner callback is evidence of completion; the workflow never assumes
    // a build succeeded just because a job was queued. The teams:ready event is
    // sent by the evidence route once every merge-ready report is approved.
    const teamsDone = await step.waitForEvent('P4_teams_ready', {
      type: `teams:ready:${projectId}`,
      timeout: '72 hours',
    });
    if ((teamsDone.payload as { decision?: string } | undefined)?.decision === 'cancel') {
      throw new Error('Project cancelled during P4');
    }

    await step.do('P4_verify', async () => {
      const state = await projectStub.getState();
      const evidence = state.evidence_bundles['P4'];
      if (!evidence || evidence.envelopes.length === 0) {
        await projectStub.fail('P4 finished without an evidence envelope');
        throw new Error('No P4 evidence bundle; refusing to claim the build succeeded');
      }
      await projectStub.completeStage('P4');
    });

    // P5: Integration.
    await step.do('P5_integration', async () => {
      await this.runInRunner('integration', { projectId });
      await projectStub.completeStage('P5');
    });

    // P6: Security.
    await step.do('P6_security', async () => {
      await this.runSecurity(projectId);
      await projectStub.completeStage('P6');
    });

    // P7: QA.
    await step.do('P7_qa', async () => {
      await this.runQA(projectId);
      await projectStub.completeStage('P7');
    });

    // P8: Consultants.
    await step.do('P8_consultants', async () => {
      await this.runConsultants(projectId);
      await projectStub.completeStage('P8');
    });

    // P9: Deploy and CTO test.
    await step.do('P9_deploy', async () => {
      await this.runInRunner('deploy', { projectId });
      await this.runInRunner('cto_test', { projectId });
      await projectStub.completeStage('P9');
    });

    // P10: CEO acceptance test.
    await step.do('P10_ceo_test', async () => {
      await this.runInRunner('ceo_test', { projectId });
      await projectStub.completeStage('P10');
    });

    // P11: Release - prepare the package, then wait for Gate B.
    await step.do('P11_release_prep', async () => {
      await this.runInRunner('release', { projectId });
      await projectStub.completeStage('P11');
      await projectStub.appendEvent({
        type: 'gate_ready',
        gate: 'B',
        project_id: projectId,
        account_id: accountId,
      });
    });

    const gateB = await step.waitForEvent('gate_B_approval', {
      type: 'gate:B',
      timeout: '7 days',
    });
    if ((gateB.payload as { decision?: string } | undefined)?.decision === 'cancel') {
      throw new Error('Project cancelled at Gate B');
    }

    // P12: Close.
    await step.do('P12_close', async () => {
      await this.runInRunner('close', { projectId });
      await projectStub.completeStage('P12');
      await projectStub.updateState({ status: 'completed' });
    });
  }

  private async runResearch(projectId: string, spec: ProjectSpec): Promise<void> {
    await Promise.all([
      this.runInRunner('rea', { projectId, spec }),
      this.runInRunner('license', { projectId, spec }),
    ]);
  }

  private async runSecurity(projectId: string): Promise<void> {
    const scanners = ['semgrep', 'trivy', 'gitleaks', 'nuclei', 'zap', 'testssl'];
    await Promise.all(scanners.map((scanner) => this.runInRunner(`security:${scanner}`, { projectId })));
  }

  private async runQA(projectId: string): Promise<void> {
    await Promise.all([
      this.runInRunner('qa:e2e', { projectId }),
      this.runInRunner('qa:api', { projectId }),
      this.runInRunner('qa:load', { projectId }),
    ]);
  }

  private async runConsultants(projectId: string): Promise<void> {
    await Promise.all([
      this.runInRunner('consultant:architecture', { projectId }),
      this.runInRunner('consultant:coding', { projectId }),
      this.runInRunner('consultant:independent', { projectId }),
    ]);
  }

  private async runInRunner(taskType: string, payload: Record<string, unknown>): Promise<void> {
    await this.env.TASK_QUEUE.send({
      type: 'runner_job',
      taskType,
      payload,
      projectId: payload['projectId'],
    });
  }
}
