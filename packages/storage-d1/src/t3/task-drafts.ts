import { and, eq } from "drizzle-orm";
import {
  assertTaskContainment,
  assertTaskDependencies,
  buildTask,
  type OperationOptions,
  type ProjectT3TaskProposal,
  type ProposedTask,
  type Task,
  toTimestamp,
} from "@bitig/core";
import { projectT3Threads, taskRunProfiles, tasks } from "../schema";
import { canRetryTaskNumber, containmentGraph, dependencyGraph, nextTaskNumber } from "../tasks/graph";
import { taskToRecord } from "../tasks/records";
import type { T3StoreScope } from "./scope";
import { profileColumns } from "./task-run-profiles";

const CONTEXT = "createTaskDrafts";

export interface CreateTaskDraftsInput {
  readonly projectId: string;
  /** Bitig ID of the conversation the tasks were proposed in. */
  readonly conversationId: string;
  readonly distilledAt: number;
  readonly proposal: ProjectT3TaskProposal;
  readonly now: number;
  /** The signed-in person who created the drafts. */
  readonly creator?: Pick<OperationOptions, "actor" | "userId" | "userAvatarUrl"> | undefined;
}

function toDraft(proposed: ProposedTask, input: CreateTaskDraftsInput, number: number): Task {
  const { id, title, description, priority, labels, parentId, dependsOn } = proposed;
  return buildTask({
    input: {
      projectId: input.projectId,
      title,
      description,
      priority,
      labels,
      parentId,
      dependsOn,
      pendingApproval: true,
      sourceThreadId: input.conversationId,
    },
    deps: { clock: () => new Date(input.now), generateId: () => id },
    number,
    actor: input.creator?.actor,
    user: input.creator,
  });
}

/** Creates a conversation's proposed tasks as drafts waiting for approval (#BIT-395). */
export class TaskDraftStore {
  constructor(private readonly scope: T3StoreScope) {}

  /**
   * Writes every draft, its run profile and the proposal's `createdAt` in one transaction, so a
   * failure leaves nothing behind. Returns an empty list when another request already created them.
   */
  async createTaskDrafts(input: CreateTaskDraftsInput): Promise<Task[]> {
    for (let attempt = 0; ; attempt++) {
      const drafts = await this.buildDrafts(input);
      try {
        await this.insertDrafts(input, drafts);
        return drafts;
      } catch (err) {
        // A concurrent request may have taken the proposal's task IDs or numbers first.
        if (await this.isCreated(input.conversationId)) return [];
        if (!canRetryTaskNumber(err, attempt)) throw err;
      }
    }
  }

  private async buildDrafts(input: CreateTaskDraftsInput): Promise<Task[]> {
    const firstNumber = await nextTaskNumber(this.scope, input.projectId);
    const drafts = input.proposal.tasks.map((proposed, index) => toDraft(proposed, input, firstNumber + index));
    const containment = [...(await containmentGraph(this.scope)), ...drafts];
    const dependencies = [...(await dependencyGraph(this.scope)), ...drafts];
    for (const draft of drafts) {
      assertTaskContainment(draft, containment, CONTEXT);
      assertTaskDependencies(draft, dependencies, CONTEXT);
    }
    return drafts;
  }

  private async insertDrafts(input: CreateTaskDraftsInput, drafts: readonly Task[]): Promise<void> {
    const { db } = this.scope;
    const createdAt = toTimestamp(new Date(input.now));
    const profiles = input.proposal.tasks.flatMap(({ id, runProfile }) =>
      runProfile
        ? [
            {
              taskId: id,
              ...profileColumns({ ...runProfile, source: "agent" }),
              updatedBy: input.creator?.userId,
              updatedAt: input.now,
            },
          ]
        : [],
    );
    await db.batch([
      db
        .update(projectT3Threads)
        .set({ taskProposal: { ...input.proposal, createdAt }, updatedAt: input.now })
        // A newer distillation captured meanwhile keeps its own proposal.
        .where(and(eq(projectT3Threads.id, input.conversationId), eq(projectT3Threads.distilledAt, input.distilledAt))),
      ...drafts.map((draft) => db.insert(tasks).values(taskToRecord(draft))),
      ...profiles.map((profile) => db.insert(taskRunProfiles).values(profile)),
    ]);
  }

  private async isCreated(conversationId: string): Promise<boolean> {
    const row = await this.scope.db
      .select({ taskProposal: projectT3Threads.taskProposal })
      .from(projectT3Threads)
      .where(eq(projectT3Threads.id, conversationId))
      .get();
    return row?.taskProposal?.createdAt !== undefined;
  }
}
