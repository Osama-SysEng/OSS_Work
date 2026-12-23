import { DurableObject } from 'cloudflare:workers';
import type { Env } from '../env.ts';
import type { Project, ProjectSpec, ProjectState, ProjectEvent, Task, ConnectionPlan, GateKind, GateDecision } from '../types';

export class ProjectDurableObject extends DurableObject<Env> {
  private state: DurableObjectState;
  override env: Env;
  private projectState: ProjectState | null = null;
  // Restored from storage on first use. A Durable Object can hibernate and be
  // re-created, and an in-memory counter would then reuse event ids that already
  // exist in D1 (job_id + event_id is the primary key).
  private eventCounter: number | null = null;

  constructor(state: DurableObjectState, env: Env) {
    super(state, env);
    this.state = state;
    this.env = env;
  }

  private async nextEventId(): Promise<number> {
    if (this.eventCounter === null) {
      const stored = await this.state.storage.get('event_counter');
      this.eventCounter = typeof stored === 'number' ? stored : 0;
    }
    this.eventCounter += 1;
    await this.state.storage.put('event_counter', this.eventCounter);
    return this.eventCounter;
  }

  private async currentEventId(): Promise<number> {
    if (this.eventCounter === null) {
      const stored = await this.state.storage.get('event_counter');
      this.eventCounter = typeof stored === 'number' ? stored : 0;
    }
    return this.eventCounter;
  }

  async initialize(project: Project, spec: ProjectSpec): Promise<void> {
    this.projectState = {
      project,
      stage: 'P0',
      status: 'running',
      current_tasks: [],
      completed_stages: [],
      evidence_bundles: {},
      contracts: null,
      connection_plan: null,
      plan: null,
      research: null,
      licenses: null,
      triads: {},
    };

    await this.state.storage.put('state', this.projectState);
    await this.appendEvent({ type: 'project_created', project, spec });
  }

  async getState(): Promise<ProjectState> {
    if (!this.projectState) {
      this.projectState = await this.state.storage.get('state') as ProjectState;
    }
    return this.projectState!;
  }

  async updateState(partial: Partial<ProjectState>): Promise<void> {
    if (!this.projectState) await this.getState();
    this.projectState = { ...this.projectState!, ...partial };
    await this.state.storage.put('state', this.projectState);
  }

  async appendEvent(event: { type: string; json?: unknown; [key: string]: unknown }): Promise<void> {
    const eventId = await this.nextEventId();
    const fullEvent: ProjectEvent = {
      event_id: eventId,
      created_at: new Date().toISOString(),
      ...event,
      type: event.type,
      json: event.json ?? event,
    };

    await this.state.storage.put(`event:${eventId}`, fullEvent);

    // D1 is a mirror for queries; the Durable Object storage above is the source
    // of truth, so a mirror failure is logged instead of breaking the stage.
    try {
      await this.env.DB.prepare(`
        INSERT OR REPLACE INTO events (job_id, event_id, type, json, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).bind(
        this.projectState?.project.id || 'unknown',
        eventId,
        event.type,
        JSON.stringify(event),
        fullEvent.created_at
      ).run();
    } catch (error) {
      console.error('[project] D1 event mirror failed; event kept in DO storage', error);
    }
  }

  async getEvents(afterId?: number): Promise<ProjectEvent[]> {
    const events: ProjectEvent[] = [];
    const startId = afterId || 0;
    const lastId = await this.currentEventId();

    for (let i = startId + 1; i <= lastId; i++) {
      const event = await this.state.storage.get(`event:${i}`) as ProjectEvent | null;
      if (event) events.push(event);
    }

    return events;
  }

  async createTask(task: Task): Promise<void> {
    const state = await this.getState();
    state.current_tasks.push(task);
    await this.updateState({ current_tasks: state.current_tasks });
    await this.appendEvent({ type: 'task_created', task });
  }

  async updateTask(taskId: string, updates: Partial<Task>): Promise<void> {
    const state = await this.getState();
    const taskIndex = state.current_tasks.findIndex(t => t.id === taskId);
    if (taskIndex >= 0) {
      state.current_tasks[taskIndex] = { ...state.current_tasks[taskIndex]!, ...updates };
      await this.updateState({ current_tasks: state.current_tasks });
      await this.appendEvent({ type: 'task_updated', task_id: taskId, updates });
    }
  }

  async getTasks(): Promise<Task[]> {
    const state = await this.getState();
    return state.current_tasks;
  }

  async approveGate(gate: GateKind, decision: GateDecision): Promise<void> {
    const state = await this.getState();

    await this.env.DB.prepare(`
      INSERT INTO approvals (id, project_id, kind, state, payload, decided_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind(
      crypto.randomUUID(),
      state.project.id,
      gate === 'A' ? 'spec' : 'publish',
      decision,
      JSON.stringify({ decision }),
      new Date().toISOString()
    ).run();

    await this.appendEvent({ type: 'gate_decision', gate, decision });

    if (decision === 'approve') {
      if (gate === 'A') {
        await this.updateState({ stage: 'P1', status: 'running' });
      } else if (gate === 'B') {
        await this.updateState({ status: 'completed' });
      }
    } else if (decision === 'cancel') {
      await this.updateState({ status: 'cancelled' });
    }
  }

  async answerQuestion(questionId: string, answer: string): Promise<void> {
    await this.appendEvent({ type: 'question_answered', question_id: questionId, answer });
  }

  async getConnectionPlan(): Promise<ConnectionPlan | null> {
    const state = await this.getState();
    return state.connection_plan;
  }

  async setConnectionPlan(plan: ConnectionPlan): Promise<void> {
    await this.updateState({ connection_plan: plan });
    await this.appendEvent({ type: 'connection_plan_set', plan });
  }

  async setResearch(report: import('../types').ResearchReport): Promise<void> {
    await this.updateState({ research: report });
    await this.appendEvent({
      type: 'research_ready',
      candidates: report.candidates.map((candidate) => ({
        id: candidate.id,
        name: candidate.name,
        license: candidate.license,
      })),
      source: report.source,
    });
  }

  async getResearch(): Promise<import('../types').ResearchReport | null> {
    const state = await this.getState();
    return state.research ?? null;
  }

  async setLicenses(report: import('../types').LicenseReport): Promise<void> {
    await this.updateState({ licenses: report });
    await this.appendEvent({
      type: 'licenses_ready',
      verdicts: report.verdicts.map((verdict) => ({
        name: verdict.name,
        verdict: verdict.verdict,
      })),
    });
  }

  async getLicenses(): Promise<import('../types').LicenseReport | null> {
    const state = await this.getState();
    return state.licenses ?? null;
  }

  async setPlan(plan: import('../types').ProjectPlan): Promise<void> {
    await this.updateState({
      plan,
      contracts: plan.contracts,
      connection_plan: plan.connection_plan,
    });
    await this.appendEvent({
      type: 'plan_ready',
      tasks: plan.tasks.length,
      active_teams: plan.active_teams,
      skipped_teams: plan.skipped_teams,
      eta_hours: plan.eta_hours,
      critical_path: plan.critical_path,
    });
  }

  async getPlan(): Promise<import('../types').ProjectPlan | null> {
    const state = await this.getState();
    if (state.plan) return state.plan;

    // Older instances predate the plan record; return null instead of
    // fabricating one from partial state.
    return null;
  }

  async setTasks(tasks: Task[]): Promise<void> {
    await this.updateState({ current_tasks: tasks });
    await this.appendEvent({ type: 'tasks_created', count: tasks.length });
  }

  async setTriadRun(run: import('../types').TriadRun): Promise<void> {
    const state = await this.getState();
    const triads = { ...(state.triads ?? {}), [run.team]: run };
    await this.updateState({ triads });
    await this.appendEvent({
      type: 'triad_updated',
      team: run.team,
      task_id: run.task_id,
      state: run.state,
      send_backs: run.send_backs,
      merge_ready: run.merge_ready ? run.merge_ready.passed : null,
    });
  }

  async getTriadRuns(): Promise<import('../types').TriadRun[]> {
    const state = await this.getState();
    return Object.values(state.triads ?? {});
  }

  async getTriadRun(team: string): Promise<import('../types').TriadRun | null> {
    const state = await this.getState();
    return state.triads?.[team] ?? null;
  }

  async setContracts(contracts: any): Promise<void> {
    await this.updateState({ contracts });
    await this.appendEvent({ type: 'contracts_frozen', contracts });
  }

  async addEvidenceBundle(stage: string, bundle: any): Promise<void> {
    const state = await this.getState();
    state.evidence_bundles[stage] = bundle;
    await this.updateState({ evidence_bundles: state.evidence_bundles });
    await this.appendEvent({ type: 'evidence_bundle_added', stage, bundle });
  }

  async completeStage(stage: string): Promise<void> {
    const state = await this.getState();
    if (!state.completed_stages.includes(stage)) {
      // Checkpoint the state just before the stage is marked done so /undo can
      // roll back to it (brief 12.4).
      const { takeCheckpoint } = await import('../services/undo');
      const checkpoints = [...(state.stage_checkpoints ?? []), takeCheckpoint(state, stage)];
      state.completed_stages.push(stage);
      await this.updateState({ completed_stages: state.completed_stages, stage_checkpoints: checkpoints });
    }
    await this.appendEvent({ type: 'stage_completed', stage });
  }

  /**
   * /undo: roll the project back to the state before its most recently
   * completed stage. Returns null when there is nothing to undo. The project
   * is left paused; resuming is explicit.
   */
  async undoStage(): Promise<{ undone: string; git_tag: string } | null> {
    const state = await this.getState();
    const { applyUndo } = await import('../services/undo');
    const result = applyUndo(state);
    if (!result) return null;
    await this.updateState(result.restored);
    await this.appendEvent({ type: 'stage_rolled_back', stage: result.undoneStage, git_tag: result.gitTag });
    return { undone: result.undoneStage, git_tag: result.gitTag };
  }

  async fail(error: string): Promise<void> {
    await this.updateState({ status: 'failed' });
    await this.appendEvent({ type: 'project_failed', error });
  }
}
