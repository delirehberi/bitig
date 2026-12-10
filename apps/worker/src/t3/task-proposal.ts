import { z } from "zod";
import {
  assertTaskContainment,
  assertTaskDependencies,
  defaultIdGenerator,
  parseTaskCode,
  type Project,
  PROJECT_T3_PROPOSAL_ERROR_MAX,
  PROJECT_T3_PROPOSED_TASKS_MAX,
  type ProjectT3TaskProposal,
  type ProposedTask,
  ProposedTaskSchema,
  ProposedRunProfileSchema,
  type RunLevel,
  type Task,
  ValidationError,
} from "@bitig/core";
import { omitUndefined } from "./records";

const TASK_KEY_MAX = 200;
const TaskKeySchema = z.string().trim().min(1).max(TASK_KEY_MAX);
const { title, description, priority, labels } = ProposedTaskSchema.shape;
const { level, effort, touches, parallelSafe, reason } = ProposedRunProfileSchema.shape;

/** The tasks as an agent writes them: optional fields may be null and extra fields are dropped. */
const ReplyTasksSchema = z
  .array(
    z.object({
      key: TaskKeySchema,
      title,
      description: description.nullish(),
      priority: priority.nullish(),
      labels: labels.nullish(),
      parent: TaskKeySchema.nullish(),
      dependsOn: z.array(TaskKeySchema).nullish(),
      runProfile: z
        .object({
          level: level.nullish(),
          effort: effort.nullish(),
          touches: touches.nullish(),
          parallelSafe: parallelSafe.nullish(),
          reason: reason.nullish(),
        })
        .nullish(),
    }),
  )
  .max(PROJECT_T3_PROPOSED_TASKS_MAX);

type ReplyTask = z.output<typeof ReplyTasksSchema>[number];

export interface TaskProposalContext {
  readonly project: Pick<Project, "id" | "key">;
  /** The project's tasks; a proposal can refer to these and to no other project. */
  readonly tasks: readonly Task[];
  readonly runLevels: readonly Pick<RunLevel, "key">[];
  readonly conversationId: string;
}

/** A reason the proposal cannot be used, worded for the person reading the conversation. */
class ProposalError extends Error {}

function parseReplyTasks(raw: unknown): ReplyTask[] {
  const parsed = ReplyTasksSchema.safeParse(raw ?? []);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const [index, ...field] = issue?.path ?? [];
    const place = typeof index === "number" ? `Task ${String(index + 1)} ${field.join(".")}: ` : "";
    throw new ProposalError(`${place}${issue?.message ?? "unreadable task list"}`);
  }
  const keys = new Set(parsed.data.map((task) => task.key));
  if (keys.size !== parsed.data.length) throw new ProposalError("Two proposed tasks use the same key.");
  return parsed.data;
}

function normalizeTitle(text: string): string {
  return text.trim().toLowerCase();
}

function findProjectTask(ref: string, { project, tasks }: TaskProposalContext): Task | undefined {
  const code = parseTaskCode(ref);
  return tasks.find(
    (task) => task.id === ref || (code !== null && code.key === project.key && code.number === task.number),
  );
}

function toRunProfile(
  profile: ReplyTask["runProfile"],
  { runLevels }: TaskProposalContext,
): ProposedTask["runProfile"] {
  if (!profile) return undefined;
  const fields = omitUndefined({
    // A level the organisation does not have falls back to its default instead of losing the plan.
    level: runLevels.some((known) => known.key === profile.level) ? (profile.level ?? undefined) : undefined,
    effort: profile.effort ?? undefined,
    touches: profile.touches ?? undefined,
    parallelSafe: profile.parallelSafe ?? undefined,
    reason: profile.reason ?? undefined,
  });
  return Object.keys(fields).length > 0 ? fields : undefined;
}

function assertNoLoops(proposed: readonly ProposedTask[], { project, tasks }: TaskProposalContext): void {
  const nodes = proposed.map((task) => ({ ...task, projectId: project.id }));
  const graph = [...tasks, ...nodes];
  try {
    for (const node of nodes) {
      assertTaskContainment(node, graph, "taskProposal");
      assertTaskDependencies(node, graph, "taskProposal");
    }
  } catch (err) {
    if (err instanceof ValidationError) throw new ProposalError("The parents or dependencies form a loop.");
    throw err;
  }
}

function resolveTasks(raw: unknown, context: TaskProposalContext): ProposedTask[] {
  const replyTasks = parseReplyTasks(raw);
  const drafted = new Map(
    context.tasks
      .filter((task) => task.sourceThreadId === context.conversationId)
      .map((task) => [normalizeTitle(task.title), task.id]),
  );
  // A task this conversation already drafted keeps its ID and is not proposed again.
  const ids = new Map(
    replyTasks.map((task) => [task.key, drafted.get(normalizeTitle(task.title)) ?? defaultIdGenerator()]),
  );
  const draftedIds = new Set(drafted.values());

  function resolveRef(task: ReplyTask, ref: string): string {
    const id = ids.get(ref) ?? findProjectTask(ref, context)?.id;
    if (id === undefined) {
      throw new ProposalError(`"${task.title}" refers to "${ref}", which is not in this plan or project.`);
    }
    return id;
  }

  const proposed = replyTasks.flatMap((task): ProposedTask[] => {
    const id = resolveRef(task, task.key);
    if (draftedIds.has(id)) return [];
    const dependsOn = [...new Set((task.dependsOn ?? []).map((ref) => resolveRef(task, ref)))];
    return [
      {
        id,
        title: task.title,
        description: task.description ?? "",
        ...omitUndefined({
          priority: task.priority ?? undefined,
          labels: task.labels ?? undefined,
          parentId: task.parent ? resolveRef(task, task.parent) : undefined,
          dependsOn: dependsOn.length > 0 ? dependsOn : undefined,
          runProfile: toRunProfile(task.runProfile, context),
        }),
      },
    ];
  });
  assertNoLoops(proposed, context);
  return proposed;
}

/**
 * Turns the untrusted `tasks` of a Distill reply into a proposal for the conversation's project
 * (#BIT-395): validates them, assigns their IDs, and resolves parents and dependencies. A plan that
 * cannot be created as written becomes an `error`, never a partial plan.
 */
export function resolveTaskProposal(raw: unknown, context: TaskProposalContext): ProjectT3TaskProposal {
  try {
    return { tasks: resolveTasks(raw, context) };
  } catch (err) {
    if (!(err instanceof ProposalError)) throw err;
    const message = `The proposed tasks cannot be created. ${err.message}`;
    return { tasks: [], error: message.slice(0, PROJECT_T3_PROPOSAL_ERROR_MAX) };
  }
}
