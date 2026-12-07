import type { TaskWithCode } from "../ticket-codes";
import type { Project } from "../types";
import { clipPlanningText, compactSingleLine, sanitizePlanningContextText } from "./planning-text";
import type { BuildProjectT3PlanningContextInput, ProjectPlanningRecentNote } from "./project-context";
import { ELLIPSIS } from "./text";

export interface PlanningContextTierLimits {
  readonly descChars: number;
  readonly resourceCap: number;
  readonly knowledgeCap: number;
  readonly taskCap: number;
  readonly noteCap: number;
  readonly titleChars: number;
  readonly snippetChars: number;
}

export const PLANNING_CONTEXT_TIERS: readonly PlanningContextTierLimits[] = [
  { descChars: 500, resourceCap: 6, knowledgeCap: 5, taskCap: 5, noteCap: 5, titleChars: 90, snippetChars: 160 },
  { descChars: 340, resourceCap: 4, knowledgeCap: 3, taskCap: 4, noteCap: 3, titleChars: 75, snippetChars: 120 },
  { descChars: 200, resourceCap: 3, knowledgeCap: 2, taskCap: 3, noteCap: 2, titleChars: 60, snippetChars: 90 },
  { descChars: 110, resourceCap: 2, knowledgeCap: 1, taskCap: 2, noteCap: 1, titleChars: 45, snippetChars: 60 },
];

export const PLANNING_CONTEXT_MCP_FOOTER =
  "Use Bitig MCP (`list_tasks`, `get_task`, `list_comments`) for full details or items omitted above.";

const LABEL_CHARS = 50;
const AUTHOR_CHARS = 30;
const BLOCK_REASON_CHARS = 60;
const SHOWN_BLOCKERS = 3;

/** Open project tasks by state, plus the codes of the tasks that block each one. */
export interface PlanningTaskBuckets {
  readonly openCount: number;
  readonly inProgress: readonly TaskWithCode[];
  readonly todo: readonly TaskWithCode[];
  readonly blocked: readonly TaskWithCode[];
  readonly pendingApproval: readonly TaskWithCode[];
  readonly blockersByTaskId: ReadonlyMap<string, readonly string[]>;
}

function moreLine(omitted: number): string[] {
  return omitted > 0 ? [`- ${ELLIPSIS} ${String(omitted)} more`] : [];
}

function renderIntro(
  project: BuildProjectT3PlanningContextInput["project"],
  limits: PlanningContextTierLimits,
): string {
  const name = `## Project context: "${compactSingleLine(project.name)}"`;
  const header = project.key ? `${name} (key: ${compactSingleLine(project.key)})` : name;
  const description = sanitizePlanningContextText(project.description)
    .trim()
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n");
  return description.length > 0 ? `${header}\n${clipPlanningText(description, limits.descChars)}` : header;
}

function renderResources(resources: Project["resources"] = [], limits: PlanningContextTierLimits): string[] {
  if (resources.length === 0) return [];
  const shown = resources.slice(0, limits.resourceCap);
  const lines = shown.map(
    (res) =>
      `- [${res.type}] ${clipPlanningText(compactSingleLine(res.label), LABEL_CHARS)}: ${sanitizePlanningContextText(res.url)}`,
  );
  return [["### Resources", ...lines, ...moreLine(resources.length - shown.length)].join("\n")];
}

function renderKnowledge(input: BuildProjectT3PlanningContextInput, limits: PlanningContextTierLimits): string[] {
  const { knowledgeEntries: entries = [], totalKnowledgeCount = 0 } = input;
  if (entries.length === 0) return [];
  const shown = entries.slice(0, limits.knowledgeCap);
  const lines = shown.map((entry) => {
    const titlePrefix = entry.title ? `${clipPlanningText(compactSingleLine(entry.title), LABEL_CHARS)}: ` : "";
    return `- ${titlePrefix}${clipPlanningText(compactSingleLine(entry.content), limits.snippetChars)}`;
  });
  const total = Math.max(entries.length, totalKnowledgeCount);
  return [["### Knowledge base", ...lines, ...moreLine(total - shown.length)].join("\n")];
}

function noteTag(note: ProjectPlanningRecentNote): string {
  if (note.kind === "decision") return "decision";
  return note.author ? `comment by ${clipPlanningText(compactSingleLine(note.author), AUTHOR_CHARS)}` : "comment";
}

function renderRecentNotes(input: BuildProjectT3PlanningContextInput, limits: PlanningContextTierLimits): string[] {
  const { recentNotes: notes = [], totalRecentNotesCount = 0 } = input;
  if (notes.length === 0) return [];
  const shown = notes.slice(0, limits.noteCap);
  const lines = shown.map(
    (note) =>
      `- ${compactSingleLine(note.taskCode)} (${noteTag(note)}): ${clipPlanningText(compactSingleLine(note.text), limits.snippetChars)}`,
  );
  const total = Math.max(notes.length, totalRecentNotesCount);
  return [["### Recent decisions & comments", ...lines, ...moreLine(total - shown.length)].join("\n")];
}

function inProgressSuffix(task: TaskWithCode): string {
  return task.status === "in_progress" && task.needsHuman !== undefined
    ? ` (needs human: ${clipPlanningText(compactSingleLine(task.needsHuman), LABEL_CHARS)})`
    : "";
}

function blockReasonSuffix(task: TaskWithCode, blockerCodes: readonly string[]): string {
  const reasons: string[] = [];
  if (blockerCodes.length > 0) {
    const hidden = blockerCodes.length - SHOWN_BLOCKERS;
    const extra = hidden > 0 ? `, ${ELLIPSIS} ${String(hidden)} more` : "";
    reasons.push(`blocked by ${blockerCodes.slice(0, SHOWN_BLOCKERS).join(", ")}${extra}`);
  }
  if (task.needsHuman !== undefined) {
    reasons.push(`needs human: ${clipPlanningText(compactSingleLine(task.needsHuman), BLOCK_REASON_CHARS)}`);
  }
  return reasons.length > 0 ? ` (${reasons.join("; ")})` : "";
}

function renderOpenTasks(buckets: PlanningTaskBuckets, limits: PlanningContextTierLimits): string {
  const { inProgress, todo, blocked, pendingApproval, blockersByTaskId } = buckets;
  const renderBucket = (
    label: string,
    bucket: readonly TaskWithCode[],
    suffix: (task: TaskWithCode) => string = inProgressSuffix,
  ): string[] => {
    if (bucket.length === 0) return [`- ${label} (0): none`];
    const shown = bucket.slice(0, limits.taskCap);
    return [
      `- ${label} (${String(bucket.length)}):`,
      ...shown.map(
        (task) =>
          `  - ${task.code ?? task.id}: ${clipPlanningText(compactSingleLine(task.title), limits.titleChars)}${suffix(task)}`,
      ),
      ...moreLine(bucket.length - shown.length).map((line) => `  ${line}`),
    ];
  };
  return [
    `### Open tasks (${String(buckets.openCount)} total — ${String(inProgress.length)} in progress, ${String(todo.length)} todo, ${String(blocked.length)} blocked, ${String(pendingApproval.length)} pending approval)`,
    ...renderBucket("In progress", inProgress),
    ...renderBucket("Todo", todo),
    ...renderBucket("Blocked", blocked, (task) => blockReasonSuffix(task, blockersByTaskId.get(task.id) ?? [])),
    ...renderBucket("Pending approval", pendingApproval),
  ].join("\n");
}

export function renderPlanningContext(
  input: BuildProjectT3PlanningContextInput,
  buckets: PlanningTaskBuckets,
  limits: PlanningContextTierLimits,
): string {
  return [
    renderIntro(input.project, limits),
    ...renderResources(input.project.resources, limits),
    ...renderKnowledge(input, limits),
    renderOpenTasks(buckets, limits),
    ...renderRecentNotes(input, limits),
    PLANNING_CONTEXT_MCP_FOOTER,
  ].join("\n\n");
}
