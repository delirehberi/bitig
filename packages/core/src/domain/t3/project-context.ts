import type { Project, Task } from "../types";
import { type TaskWithCode, withTaskCodes } from "../ticket-codes";
import { isPendingFeedbackTask } from "../feedback";
import { blockingTasks } from "../dependencies";
import { compareTasks } from "../entities";
import { ELLIPSIS } from "./text";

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

const CONTEXT_TAG_SANITIZE_PATTERN = /<(\/?bitig-project-context)>/gi;

export function sanitizePlanningContextText(text: string): string {
  return text.replace(CONTEXT_TAG_SANITIZE_PATTERN, "&lt;$1&gt;");
}

function compactSingleLine(text: string): string {
  return sanitizePlanningContextText(text).replace(/\s+/g, " ").trim();
}

function clipPlanningText(text: string, maxChars: number): string {
  if (maxChars <= 0) return "";
  if (text.length <= maxChars) return text;
  if (maxChars <= ELLIPSIS.length) return ELLIPSIS.slice(0, maxChars);
  return `${text.slice(0, maxChars - ELLIPSIS.length).trimEnd()}${ELLIPSIS}`;
}

interface PlanningContextTierLimits {
  readonly descChars: number;
  readonly resourceCap: number;
  readonly knowledgeCap: number;
  readonly taskCap: number;
  readonly noteCap: number;
  readonly titleChars: number;
  readonly snippetChars: number;
}

const PLANNING_CONTEXT_TIERS: readonly PlanningContextTierLimits[] = [
  { descChars: 500, resourceCap: 6, knowledgeCap: 5, taskCap: 5, noteCap: 5, titleChars: 90, snippetChars: 160 },
  { descChars: 340, resourceCap: 4, knowledgeCap: 3, taskCap: 4, noteCap: 3, titleChars: 75, snippetChars: 120 },
  { descChars: 200, resourceCap: 3, knowledgeCap: 2, taskCap: 3, noteCap: 2, titleChars: 60, snippetChars: 90 },
  { descChars: 110, resourceCap: 2, knowledgeCap: 1, taskCap: 2, noteCap: 1, titleChars: 45, snippetChars: 60 },
];

const PLANNING_CONTEXT_MCP_FOOTER =
  "Use Bitig MCP (`list_tasks`, `get_task`, `list_comments`) for full details or items omitted above.";

/**
 * Builds a bounded (~3–4k chars) Markdown snapshot of a project's metadata, resources, optional
 * knowledge-base entries, open task buckets (`in_progress`, `todo`, `blocked`, `pending_approval`),
 * and latest decisions/comments on recently updated tasks (#BIT-271).
 */
export function buildProjectT3PlanningContext(input: BuildProjectT3PlanningContextInput): string {
  const maxChars = Math.max(200, input.maxChars ?? PROJECT_T3_CONTEXT_MAX_CHARS);
  const fullProjectStub: Project = {
    id: input.project.id,
    name: input.project.name,
    description: input.project.description,
    kind: "hobby",
    createdAt: "1970-01-01T00:00:00.000Z",
    updatedAt: "1970-01-01T00:00:00.000Z",
    ...(input.project.key !== undefined ? { key: input.project.key } : {}),
    ...(input.project.resources !== undefined ? { resources: input.project.resources } : {}),
  };
  const projectsForCodes = input.allProjects?.some((p) => p.id === input.project.id)
    ? input.allProjects
    : [...(input.allProjects ?? []), fullProjectStub];
  const codedAll = withTaskCodes(input.allTasks ?? input.tasks, projectsForCodes);
  const byId = new Map<string, TaskWithCode>(codedAll.map((task) => [task.id, task]));

  const openTasks = codedAll.filter(
    (task) =>
      task.projectId === input.project.id &&
      (task.status === "todo" || task.status === "in_progress") &&
      !isPendingFeedbackTask(task),
  );

  const blockersByTaskId = new Map<string, readonly string[]>();
  for (const task of openTasks) {
    const codes = blockingTasks(task, byId).map((blocker) => blocker.code ?? blocker.id);
    blockersByTaskId.set(task.id, codes);
  }
  const isBlockedTask = (task: TaskWithCode): boolean =>
    (blockersByTaskId.get(task.id)?.length ?? 0) > 0 || task.needsHuman !== undefined;

  const inProgress = openTasks
    .filter((task) => task.status === "in_progress")
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt) || compareTasks(left, right));
  const todo = openTasks
    .filter((task) => task.status === "todo" && task.pendingApproval !== true && !isBlockedTask(task))
    .sort(compareTasks);
  const blocked = openTasks
    .filter((task) => task.pendingApproval !== true && isBlockedTask(task))
    .sort(compareTasks);
  const pendingApproval = openTasks
    .filter((task) => task.pendingApproval === true)
    .sort(compareTasks);

  const resources = input.project.resources ?? [];
  const knowledgeEntries = input.knowledgeEntries ?? [];
  const totalKnowledgeCount = Math.max(knowledgeEntries.length, input.totalKnowledgeCount ?? knowledgeEntries.length);
  const recentNotes = input.recentNotes ?? [];
  const totalNotesCount = Math.max(recentNotes.length, input.totalRecentNotesCount ?? recentNotes.length);

  const headerLine = input.project.key
    ? `## Project context: "${compactSingleLine(input.project.name)}" (key: ${compactSingleLine(input.project.key)})`
    : `## Project context: "${compactSingleLine(input.project.name)}"`;
  const normalizedDescription = sanitizePlanningContextText(input.project.description)
    .trim()
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n");

  const renderTier = (limits: PlanningContextTierLimits): string => {
    const sections: string[] = [];
    const introLines = [headerLine];
    if (normalizedDescription.length > 0) {
      introLines.push(clipPlanningText(normalizedDescription, limits.descChars));
    }
    sections.push(introLines.join("\n"));

    if (resources.length > 0) {
      const shown = resources.slice(0, limits.resourceCap);
      const lines = ["### Resources"];
      for (const res of shown) {
        lines.push(`- [${res.type}] ${clipPlanningText(compactSingleLine(res.label), 50)}: ${sanitizePlanningContextText(res.url)}`);
      }
      const omitted = resources.length - shown.length;
      if (omitted > 0) {
        lines.push(`- ${ELLIPSIS} ${String(omitted)} more`);
      }
      sections.push(lines.join("\n"));
    }

    if (knowledgeEntries.length > 0) {
      const shown = knowledgeEntries.slice(0, limits.knowledgeCap);
      const lines = ["### Knowledge base"];
      for (const entry of shown) {
        const titlePrefix = entry.title ? `${clipPlanningText(compactSingleLine(entry.title), 50)}: ` : "";
        lines.push(`- ${titlePrefix}${clipPlanningText(compactSingleLine(entry.content), limits.snippetChars)}`);
      }
      const omitted = totalKnowledgeCount - shown.length;
      if (omitted > 0) {
        lines.push(`- ${ELLIPSIS} ${String(omitted)} more`);
      }
      sections.push(lines.join("\n"));
    }

    const formatTaskLine = (task: TaskWithCode, includeBlockReason: boolean): string => {
      const code = task.code ?? task.id;
      const title = clipPlanningText(compactSingleLine(task.title), limits.titleChars);
      if (!includeBlockReason) {
        const inlineHuman =
          task.status === "in_progress" && task.needsHuman !== undefined
            ? ` (needs human: ${clipPlanningText(compactSingleLine(task.needsHuman), 50)})`
            : "";
        return `  - ${code}: ${title}${inlineHuman}`;
      }
      const reasons: string[] = [];
      const blockerCodes = blockersByTaskId.get(task.id) ?? [];
      if (blockerCodes.length > 0) {
        const shownBlockers = blockerCodes.slice(0, 3).join(", ");
        const extraBlockers =
          blockerCodes.length > 3 ? `, ${ELLIPSIS} ${String(blockerCodes.length - 3)} more` : "";
        reasons.push(`blocked by ${shownBlockers}${extraBlockers}`);
      }
      if (task.needsHuman !== undefined) {
        reasons.push(`needs human: ${clipPlanningText(compactSingleLine(task.needsHuman), 60)}`);
      }
      return `  - ${code}: ${title}${reasons.length > 0 ? ` (${reasons.join("; ")})` : ""}`;
    };

    const appendBucket = (
      lines: string[],
      label: string,
      bucket: readonly TaskWithCode[],
      includeBlockReason = false,
    ): void => {
      if (bucket.length === 0) {
        lines.push(`- ${label} (0): none`);
        return;
      }
      lines.push(`- ${label} (${String(bucket.length)}):`);
      const shown = bucket.slice(0, limits.taskCap);
      for (const task of shown) {
        lines.push(formatTaskLine(task, includeBlockReason));
      }
      const omitted = bucket.length - shown.length;
      if (omitted > 0) {
        lines.push(`  - ${ELLIPSIS} ${String(omitted)} more`);
      }
    };

    const taskLines = [
      `### Open tasks (${String(openTasks.length)} total — ${String(inProgress.length)} in progress, ${String(todo.length)} todo, ${String(blocked.length)} blocked, ${String(pendingApproval.length)} pending approval)`,
    ];
    appendBucket(taskLines, "In progress", inProgress, false);
    appendBucket(taskLines, "Todo", todo, false);
    appendBucket(taskLines, "Blocked", blocked, true);
    appendBucket(taskLines, "Pending approval", pendingApproval, false);
    sections.push(taskLines.join("\n"));

    if (recentNotes.length > 0) {
      const shown = recentNotes.slice(0, limits.noteCap);
      const lines = ["### Recent decisions & comments"];
      for (const note of shown) {
        const tag =
          note.kind === "decision"
            ? "decision"
            : note.author
              ? `comment by ${clipPlanningText(compactSingleLine(note.author), 30)}`
              : "comment";
        lines.push(`- ${compactSingleLine(note.taskCode)} (${tag}): ${clipPlanningText(compactSingleLine(note.text), limits.snippetChars)}`);
      }
      const omitted = totalNotesCount - shown.length;
      if (omitted > 0) {
        lines.push(`- ${ELLIPSIS} ${String(omitted)} more`);
      }
      sections.push(lines.join("\n"));
    }

    sections.push(PLANNING_CONTEXT_MCP_FOOTER);
    return sections.join("\n\n");
  };

  let rendered = "";
  for (const tier of PLANNING_CONTEXT_TIERS) {
    rendered = renderTier(tier);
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
