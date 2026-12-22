import { DurableObject } from 'cloudflare:workers';
import type { Env } from '../env.ts';
import type { ProjectWorkflowParams, WorkflowStatus } from '../types';

export class WorkflowDurableObject extends DurableObject<Env> {
  private state: DurableObjectState;
  override env: Env;
  private workflowId: string;

  constructor(state: DurableObjectState, env: Env) {
    super(state, env);
    this.state = state;
    this.env = env;
    this.workflowId = state.id.toString();
  }

  async start(params: ProjectWorkflowParams): Promise<string> {
    const instanceId = `wf_${params.projectId}_${Date.now()}`;

    await this.state.storage.put('workflow', {
      instanceId,
      projectId: params.projectId,
      accountId: params.accountId,
      spec: params.spec,
      status: 'running',
      currentStep: 'P0_intake',
      completedSteps: [],
      createdAt: new Date().toISOString(),
    });

    // Start the workflow execution (in background)
    this.executeWorkflow(params).catch(console.error);

    return instanceId;
  }

  private async executeWorkflow(params: ProjectWorkflowParams): Promise<void> {
    const projectDO = this.env.PROJECT_DO.idFromName(params.projectId);
    const projectStub = this.env.PROJECT_DO.get(projectDO);

    try {
      // P0: Intake
      await this.updateStep('P0_intake');
      await this.runIntake(params, projectStub);

      // P1: Dispatch
      await this.updateStep('P1_dispatch');
      await projectStub.completeStage('P1');

      // P2: Research & Licensing
      await this.updateStep('P2_research');
      await this.runResearch(params, projectStub);
      await projectStub.completeStage('P2');

      // P3: Planning
      await this.updateStep('P3_planning');
      await this.runPlanning(params, projectStub);
      await projectStub.completeStage('P3');

      // Connect step (after P3)
      await this.updateStep('connect');
      await this.waitForConnections(params.projectId);

      // P4: Build
      await this.updateStep('P4_build');
      await this.runBuild(params, projectStub);
      await projectStub.completeStage('P4');

      // P5: Integration
      await this.updateStep('P5_integration');
      await this.runIntegration(params, projectStub);
      await projectStub.completeStage('P5');

      // P6: Security
      await this.updateStep('P6_security');
      await this.runSecurity(params, projectStub);
      await projectStub.completeStage('P6');

      // P7: QA
      await this.updateStep('P7_qa');
      await this.runQA(params, projectStub);
      await projectStub.completeStage('P7');

      // P8: Consultants
      await this.updateStep('P8_consultants');
      await this.runConsultants(params, projectStub);
      await projectStub.completeStage('P8');

      // P9: Deploy & CTO Test
      await this.updateStep('P9_deploy');
      await this.runDeploy(params, projectStub);
      await projectStub.completeStage('P9');

      // P10: CEO Acceptance
      await this.updateStep('P10_ceo_test');
      await this.runCEOTest(params, projectStub);
      await projectStub.completeStage('P10');

      // P11: Release
      await this.updateStep('P11_release');
      await this.runRelease(params, projectStub);
      await projectStub.completeStage('P11');

      // P12: Close
      await this.updateStep('P12_close');
      await this.runClose(params, projectStub);
      await projectStub.completeStage('P12');

      await this.updateStatus('completed');

    } catch (error) {
      console.error('[Workflow] Execution failed:', error);
      await projectStub.fail(error instanceof Error ? error.message : 'Unknown error');
      await this.updateStatus('failed');
    }
  }

  private async updateStep(step: string): Promise<void> {
    const current = (await this.state.storage.get('workflow')) as Record<string, unknown> | undefined;
    await this.state.storage.put('workflow', {
      ...(current ?? {}),
      currentStep: step,
    });
  }

  private async updateStatus(status: WorkflowStatus['state']): Promise<void> {
    const current = (await this.state.storage.get('workflow')) as Record<string, unknown> | undefined;
    await this.state.storage.put('workflow', {
      ...(current ?? {}),
      status,
    });
  }

  private async runIntake(params: ProjectWorkflowParams, projectStub: any): Promise<void> {
    // CEO intake - score completeness, ask questions if needed
    // In real implementation, this would use the ModelRouter with CEO prompt
    console.log('[Workflow] P0 Intake for', params.projectId);
  }

  private async runResearch(params: ProjectWorkflowParams, projectStub: any): Promise<void> {
    // REA team + License team
    console.log('[Workflow] P2 Research for', params.projectId);
  }

  private async runPlanning(params: ProjectWorkflowParams, projectStub: any): Promise<void> {
    // CTO + Architecture team - create tasks.json, contracts, connection plan
    console.log('[Workflow] P3 Planning for', params.projectId);
  }

  private async waitForConnections(projectId: string): Promise<void> {
    // Wait for all required connections to be green
    // In real implementation, this would be a waitForEvent in the Workflow
    console.log('[Workflow] Waiting for connections for', projectId);
  }

  private async runBuild(params: ProjectWorkflowParams, projectStub: any): Promise<void> {
    // Active teams (max 3 parallel) execute tasks
    console.log('[Workflow] P4 Build for', params.projectId);
  }

  private async runIntegration(params: ProjectWorkflowParams, projectStub: any): Promise<void> {
    // Integration team merges branches
    console.log('[Workflow] P5 Integration for', params.projectId);
  }

  private async runSecurity(params: ProjectWorkflowParams, projectStub: any): Promise<void> {
    // Security lead + 3 sub-teams scan
    console.log('[Workflow] P6 Security for', params.projectId);
  }

  private async runQA(params: ProjectWorkflowParams, projectStub: any): Promise<void> {
    // QA team runs E2E, API, load tests
    console.log('[Workflow] P7 QA for', params.projectId);
  }

  private async runConsultants(params: ProjectWorkflowParams, projectStub: any): Promise<void> {
    // 3 consultants review
    console.log('[Workflow] P8 Consultants for', params.projectId);
  }

  private async runDeploy(params: ProjectWorkflowParams, projectStub: any): Promise<void> {
    // Deploy to target, CTO runs technical test
    console.log('[Workflow] P9 Deploy for', params.projectId);
  }

  private async runCEOTest(params: ProjectWorkflowParams, projectStub: any): Promise<void> {
    // CEO runs real-world acceptance test
    console.log('[Workflow] P10 CEO Test for', params.projectId);
  }

  private async runRelease(params: ProjectWorkflowParams, projectStub: any): Promise<void> {
    // GitHub engineer creates repo, release, LinkedIn package
    console.log('[Workflow] P11 Release for', params.projectId);
  }

  private async runClose(params: ProjectWorkflowParams, projectStub: any): Promise<void> {
    // Final report + knowledge base update (brief 8.10): record how this
    // project ended so P0/P3 of the next similar task starts from it.
    console.log('[Workflow] P12 Close for', params.projectId);
    try {
      const { d1KnowledgeStore } = await import('../services/knowledge');
      const state = await projectStub.getState();
      const project = state?.project;
      if (!project) return;
      const store = d1KnowledgeStore(this.env.DB);
      // runClose only runs on the success path; a failed project is recorded
      // by the fail() path. Lite mode legitimately skips P8, so stage count
      // is not an outcome signal.
      const failed = state.status === 'failed';
      await store.insert({
        id: `kb_${params.projectId}`,
        account_id: project.account_id,
        project_id: project.id,
        task_type: project.type,
        summary: `Project ${project.id} finished at stage ${state.stage ?? 'unknown'} (${state.status})`,
        outcome: failed ? 'failure' : 'success',
        rating: null,
        tags: [],
        plan_ref: state.plan ? `d1://plans/${params.projectId}` : null,
        created_at: new Date().toISOString(),
      });
    } catch (error) {
      // Knowledge capture must never fail the project close.
      console.error('[Workflow] Knowledge capture failed:', error);
    }
  }

  async getStatus(): Promise<WorkflowStatus> {
    const workflow = await this.state.storage.get('workflow') as any;
    return {
      instance_id: workflow?.instanceId || this.workflowId,
      state: workflow?.status || 'unknown',
      current_step: workflow?.currentStep || 'none',
      completed_steps: workflow?.completedSteps || [],
    };
  }

  async pause(): Promise<void> {
    await this.updateStatus('paused');
  }

  async resume(): Promise<void> {
    await this.updateStatus('running');
  }

  async stop(): Promise<void> {
    await this.updateStatus('cancelled');
  }
}
