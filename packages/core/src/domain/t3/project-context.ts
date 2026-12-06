import type { Project, Task } from "../types";
import { type TaskWithCode, withTaskCodes } from "../ticket-codes";
import { isPendingFeedbackTask } from "../feedback";
import { blockingTasks } from "../dependencies";
import { compareTasks } from "../entities";
import { ELLIPSIS } from "./text";
import {
  PLANNING_CONTEXT_MCP_FOOTER,
  PLANNING_CONTEXT_TIERS,
  type PlanningTaskBuckets,
  renderPlanningContext,
} from "./planning-render";
import { clipPlanningText } from "./planning-text";

export const PROJECT_T3_CONTEXT_OPEN_TAG = "<bitig-project-context>";
export const PROJECT_T3_CONTEXT_CLOSE_TAG = "</bitig-project-context>";
/** Default character cap (~3.6k chars) for injected planning context (#BIT-271). */
export const PROJECT_T3_CONTEXT_MAX_CHARS = 3_600;

/** One entry from the project knowledge base (agent-team work / conversation distillation, #BIT-271). */
export interface ProjectPlanningKnowledgeEntry {
  readonly id?: string | undefined;
  readonly title?: string | undefined;
  readonly content: string;
  readonly updatedAt?: string | undefined;
}

/** One recent decision or comment on a recently updated task in the project (#BIT-271). */
export interface ProjectPlanningRecentNote {
  readonly kind: "decision" | "comment";
  readonly taskCode: string;
  readonly taskTitle?: string | undefined;
  readonly author?: string | undefined;
  readonly text: string;
  readonly timestamp: string;
}

export interface BuildProjectT3PlanningContextInput {
  readonly project: Pick<Project, "id" | "name" | "description" | "key" | "resources">;
  readonly tasks: readonly Task[];
  /** Optional full project/task lists so cross-project `dependsOn` blockers resolve to ticket codes. */
  readonly allProjects?: readonly Project[] | undefined;
  readonly allTasks?: readonly Task[] | undefined;
  readonly recentNotes?: readonly ProjectPlanningRecentNote[] | undefined;
  readonly totalRecentNotesCount?: number | undefined;
  readonly knowledgeEntries?: readonly ProjectPlanningKnowledgeEntry[] | undefined;
  readonly totalKnowledgeCount?: number | undefined;
  readonly maxChars?: number | undefined;
}

const MIN_CONTEXT_CHARS = 200;
const PLACEHOLDER_TIMESTAMP = "1970-01-01T00:00:00.000Z";

/** All tasks with ticket codes; the project itself is added when `allProjects` does not hold it. */
function withPlanningTaskCodes(input: BuildProjectT3PlanningContextInput): readonly TaskWithCode[] {
  const { project, allProjects = [], allTasks = input.tasks } = input;
  if (allProjects.some((p) => p.id === project.id)) return withTaskCodes(allTasks, allProjects);
  const projectStub: Project = {
    id: project.id,
    name: project.name,
    description: project.description,
    kind: "hobby",
    createdAt: PLACEHOLDER_TIMESTAMP,
    updatedAt: PLACEHOLDER_TIMESTAMP,
    ...(project.key !== undefined ? { key: project.key } : {}),
    ...(project.resources !== undefined ? { resources: project.resources } : {}),
  };
  return withTaskCodes(allTasks, [...allProjects, projectStub]);
}

function buildPlanningTaskBuckets(input: BuildProjectT3PlanningContextInput): PlanningTaskBuckets {
  const codedAll = withPlanningTaskCodes(input);
  const byId = new Map<string, TaskWithCode>(codedAll.map((task) => [task.id, task]));
  const openTasks = codedAll.filter(
    (task) =>
      task.projectId === input.project.id &&
      (task.status === "todo" || task.status === "in_progress") &&
      !isPendingFeedbackTask(task),
  );
  const blockersByTaskId = new Map<string, readonly string[]>(
    openTasks.map((task) => [task.id, blockingTasks(task, byId).map((blocker) => blocker.code ?? blocker.id)]),
  );
  const isBlockedTask = (task: TaskWithCode): boolean =>
    (blockersByTaskId.get(task.id)?.length ?? 0) > 0 || task.needsHuman !== undefined;
  const approved = openTasks.filter((task) => task.pendingApproval !== true);

  return {
    openCount: openTasks.length,
    inProgress: openTasks
      .filter((task) => task.status === "in_progress")
      .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt) || compareTasks(left, right)),
    todo: approved.filter((task) => task.status === "todo" && !isBlockedTask(task)).sort(compareTasks),
    blocked: approved.filter(isBlockedTask).sort(compareTasks),
    pendingApproval: openTasks.filter((task) => task.pendingApproval === true).sort(compareTasks),
    blockersByTaskId,
  };
}

/**
 * Builds a bounded (~3–4k chars) Markdown snapshot of a project's metadata, resources, optional
 * knowledge-base entries, open task buckets (`in_progress`, `todo`, `blocked`, `pending_approval`),
 * and latest decisions/comments on recently updated tasks (#BIT-271).
 */
export function buildProjectT3PlanningContext(input: BuildProjectT3PlanningContextInput): string {
  const maxChars = Math.max(MIN_CONTEXT_CHARS, input.maxChars ?? PROJECT_T3_CONTEXT_MAX_CHARS);
  const buckets = buildPlanningTaskBuckets(input);

  let rendered = "";
  for (const tier of PLANNING_CONTEXT_TIERS) {
    rendered = renderPlanningContext(input, buckets, tier);
    if (rendered.length <= maxChars) {
      return rendered;
    }
  }

  const suffix = `\n${ELLIPSIS}\n\n${PLANNING_CONTEXT_MCP_FOOTER}`;
  if (suffix.length >= maxChars) {
    return clipPlanningText(rendered, maxChars);
  }
  return `${rendered.slice(0, maxChars - suffix.length).trimEnd()}${suffix}`;
}
