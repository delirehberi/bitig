import type { SaveAgentRunInput } from "./t3-store";

/** Longer than one bounded MCP call; expired claims retry with the original host request ID. */
export const T3_REQUEST_LEASE_MS = 120_000;

export interface T3QueuedRequest {
  id: string;
  host_id: string | null;
  task_id: string;
  kind: "launch" | "reply" | "message";
  payload: string;
  claim_token: string | null;
  attempted: number;
}

export interface EnqueueT3RequestInput {
  id: string;
  hostId?: string | null | undefined;
  taskId: string;
  kind: T3QueuedRequest["kind"];
  payload: string;
  now: number;
  launch?: SaveAgentRunInput;
}

function modelOptionsJson(options: SaveAgentRunInput["modelOptions"]): string | null {
  return options && options.length > 0 ? JSON.stringify(options) : null;
}

/** Bind values for the `agent_runs` upsert, in column order. */
function launchRunValues(run: SaveAgentRunInput, requestHostId: string | null): unknown[] {
  const optional = [
    run.model,
    run.providerInstanceId,
    modelOptionsJson(run.modelOptions),
    run.modelSource,
    run.levelKey,
    run.skippedReason,
    run.workspaceStrategy,
    run.parentTaskId,
    run.startedBy,
  ].map((value) => value ?? null);
  return [
    run.id,
    run.taskId,
    run.hostId ?? requestHostId,
    run.t3ProjectId,
    run.threadId,
    ...optional,
    run.startedAt,
    run.updatedAt,
    run.roleId ?? null,
    run.roleTemplateVersion ?? null,
    run.roleForkedFromVersion ?? null,
  ];
}

/** The outbox and its visible run state change together in D1 transactions. */
export class T3RequestStore {
  constructor(
    private readonly d1: D1Database,
    private readonly orgId: string,
  ) {}

  async enqueue(input: EnqueueT3RequestInput): Promise<void> {
    const hostId = input.hostId ?? input.launch?.hostId ?? null;
    const insert = this.d1
      .prepare(
        `INSERT INTO t3_run_requests
      (id, org_id, host_id, task_id, kind, payload, created_at)
      SELECT ?, ?, ?, ?, ?, ?, ? WHERE ? != 'launch' OR NOT EXISTS (
        SELECT 1 FROM t3_run_requests WHERE org_id = ? AND task_id = ? AND state IN ('queued', 'dispatching')
      ) ON CONFLICT(id) DO NOTHING`,
      )
      .bind(
        input.id,
        this.orgId,
        hostId,
        input.taskId,
        input.kind,
        input.payload,
        input.now,
        input.kind,
        this.orgId,
        input.taskId,
      );
    const update = input.launch
      ? this.#queuedLaunchRun(input.id, input.launch, hostId)
      : this.d1
          .prepare(
            `UPDATE agent_runs SET state = 'queued', updated_at = ? WHERE task_id = ?
          AND EXISTS (SELECT 1 FROM t3_run_requests WHERE id = ? AND org_id = ? AND state = 'queued')`,
          )
          .bind(input.now, input.taskId, input.id, this.orgId);
    await this.d1.batch([insert, update]);
  }

  #queuedLaunchRun(requestId: string, run: SaveAgentRunInput, hostId: string | null): D1PreparedStatement {
    return this.d1
      .prepare(
        `INSERT INTO agent_runs
          (id, task_id, host_id, t3_project_id, thread_id, state, model, provider_instance_id,
           model_options, model_source, level_key, model_skip_reason, workspace_strategy,
           parent_task_id, started_by, started_at, updated_at, role_id, role_template_version,
           role_forked_from_version)
          SELECT ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          WHERE EXISTS (SELECT 1 FROM t3_run_requests WHERE id = ? AND org_id = ? AND state = 'queued')
          ON CONFLICT(task_id) DO UPDATE SET id = excluded.id, host_id = excluded.host_id,
            t3_project_id = excluded.t3_project_id,
            thread_id = excluded.thread_id, state = 'queued', model = excluded.model,
            provider_instance_id = excluded.provider_instance_id, model_options = excluded.model_options,
            model_source = excluded.model_source, level_key = excluded.level_key,
            model_skip_reason = excluded.model_skip_reason,
            workspace_strategy = excluded.workspace_strategy,
            parent_task_id = excluded.parent_task_id, started_by = excluded.started_by,
            started_at = excluded.started_at, updated_at = excluded.updated_at,
            role_id = excluded.role_id, role_template_version = excluded.role_template_version,
            role_forked_from_version = excluded.role_forked_from_version,
            link = NULL, waiting_for_task_id = NULL,
            branch = NULL, head_sha = NULL, diff_stat = NULL, pull_request_urls = NULL`,
      )
      .bind(...launchRunValues(run, hostId), requestId, this.orgId);
  }

  async hasPending(taskId: string): Promise<boolean> {
    const row = await this.d1
      .prepare(
        `SELECT id FROM t3_run_requests
      WHERE org_id = ? AND task_id = ? AND state IN ('queued', 'dispatching') LIMIT 1`,
      )
      .bind(this.orgId, taskId)
      .first<{ id: string }>();
    return row !== null;
  }

  async listPendingTaskIds(): Promise<string[]> {
    const rows = await this.d1
      .prepare(
        `SELECT DISTINCT task_id FROM t3_run_requests
      WHERE org_id = ? AND state IN ('queued', 'dispatching') ORDER BY sequence`,
      )
      .bind(this.orgId)
      .all<{ task_id: string }>();
    return rows.results.map((r) => r.task_id);
  }

  async claim(taskId: string, token: string, now: number): Promise<T3QueuedRequest | null> {
    const claim = this.d1
      .prepare(
        `UPDATE t3_run_requests SET state = 'dispatching', claim_token = ?, lease_until = ?
      WHERE sequence = (SELECT sequence FROM t3_run_requests WHERE org_id = ? AND task_id = ?
        AND state IN ('queued', 'dispatching') ORDER BY sequence LIMIT 1)
      AND (state = 'queued' OR lease_until <= ?) RETURNING id, host_id, task_id, kind, payload, claim_token, attempted`,
      )
      .bind(token, now + T3_REQUEST_LEASE_MS, this.orgId, taskId, now);
    const update = this.d1
      .prepare(
        `UPDATE agent_runs SET state = 'working', updated_at = ? WHERE task_id = ?
      AND EXISTS (SELECT 1 FROM t3_run_requests WHERE org_id = ? AND task_id = ? AND claim_token = ?)`,
      )
      .bind(now, taskId, this.orgId, taskId, token);
    const results = await this.d1.batch<T3QueuedRequest>([claim, update]);
    return results[0]?.results[0] ?? null;
  }

  async markAttempted(id: string, token: string): Promise<boolean> {
    const result = await this.d1
      .prepare(
        `UPDATE t3_run_requests SET attempted = 1
      WHERE id = ? AND org_id = ? AND claim_token = ? AND state = 'dispatching'`,
      )
      .bind(id, this.orgId, token)
      .run();
    return result.meta.changes === 1;
  }

  async finish(request: T3QueuedRequest, state: "delivered" | "queued" | "failed", now: number): Promise<void> {
    // Token fencing prevents an expired dispatcher from finishing a newer dispatcher's claim.
    await this.d1.batch([
      this.d1
        .prepare(
          `UPDATE agent_runs SET state = CASE
        WHEN ? = 'queued' THEN 'queued' WHEN ? = 'failed' THEN 'failed'
        WHEN EXISTS (SELECT 1 FROM t3_run_requests WHERE org_id = ? AND task_id = ?
          AND id != ? AND state IN ('queued', 'dispatching')) THEN 'queued' ELSE state END,
        updated_at = ? WHERE task_id = ? AND EXISTS (
          SELECT 1 FROM t3_run_requests WHERE id = ? AND org_id = ? AND claim_token = ? AND state = 'dispatching')`,
        )
        .bind(
          state,
          state,
          this.orgId,
          request.task_id,
          request.id,
          now,
          request.task_id,
          request.id,
          this.orgId,
          request.claim_token,
        ),
      this.d1
        .prepare(
          `UPDATE t3_run_requests SET state = ?, claim_token = NULL, lease_until = NULL
        WHERE id = ? AND org_id = ? AND claim_token = ? AND state = 'dispatching'`,
        )
        .bind(state, request.id, this.orgId, request.claim_token),
    ]);
  }

  async cancel(taskId: string, now: number): Promise<boolean> {
    // Do not cancel while another caller actively holds a dispatch lease.
    const results = await this.d1.batch([
      this.d1
        .prepare(
          `UPDATE t3_run_requests SET state = 'cancelled'
        WHERE org_id = ? AND task_id = ? AND state = 'queued' AND NOT EXISTS (
          SELECT 1 FROM t3_run_requests WHERE org_id = ? AND task_id = ?
            AND state = 'dispatching')`,
        )
        .bind(this.orgId, taskId, this.orgId, taskId),
      this.d1
        .prepare(
          `UPDATE agent_runs SET state = 'stopped', updated_at = ? WHERE task_id = ?
        AND state = 'queued' AND NOT EXISTS (SELECT 1 FROM t3_run_requests
          WHERE org_id = ? AND task_id = ? AND state IN ('queued', 'dispatching'))`,
        )
        .bind(now, taskId, this.orgId, taskId),
    ]);
    return (results[0]?.meta.changes ?? 0) > 0;
  }
}
