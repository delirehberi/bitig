import {
  blockingTasks,
  dependencyLinks,
  resolveTaskRef,
  withTaskCodes,
  type Comment,
  type StorageProvider,
  type Task,
  type TaskLinkSummary,
  type TaskWithCode,
} from "@bitig/core";
import type { Command } from "commander";
import { formatOutput } from "../../io/output";
import {
  formatChecklist,
  formatComments,
  formatLinks,
  label,
  progressLabel,
  resolveProjectId,
  withCode,
} from "./helpers";

type ListedTask = TaskWithCode & { readonly blockedBy?: string[] };

interface ListTaskOptions {
  project?: string;
  needsHuman?: boolean;
  awaitingApproval?: boolean;
  json?: boolean;
}

function matchesListFilter(task: Task, options: ListTaskOptions): boolean {
  if (options.needsHuman === true && task.needsHuman === undefined) return false;
  if (options.awaitingApproval === true && task.pendingApproval !== true) return false;
  return true;
}

function formatTaskListRow(task: ListedTask, width: number): string {
  const progress = progressLabel(task);
  const progressSuffix = progress ? ` (${progress})` : "";
  const flags = [
    task.needsHuman === undefined ? "" : " [needs human]",
    task.pendingApproval === true ? " [awaiting approval]" : "",
    task.blockedBy === undefined ? "" : ` [blocked by ${task.blockedBy.join(", ")}]`,
  ].join("");
  return `${label(task).padEnd(width)}  ${task.status.padEnd(12)}  ${(task.priority ?? "-").padEnd(8)}  ${task.title}${progressSuffix}${flags}`;
}

function formatTaskListTable(list: readonly ListedTask[], width: number): string {
  if (list.length === 0) return "No tasks found.";
  const rows = list.map((t) => formatTaskListRow(t, width));
  return [`${"CODE".padEnd(width)}  STATUS        PRIORITY  TITLE`, ...rows].join("\n");
}

function formatTaskListPlain(list: readonly ListedTask[]): string {
  return list
    .map(
      (t) => `${t.id}\t${t.status}\t${t.priority ?? "-"}\t${t.title}\t${t.code ?? ""}\t${t.blockedBy?.join(",") ?? ""}`,
    )
    .join("\n");
}

function formatTaskMetadataLines(task: Task & { readonly code?: string }, blockerLabels: readonly string[]): string[] {
  const approval = task.pendingApproval === true ? "awaiting approval" : "approved";
  const blocked = blockerLabels.length > 0 ? blockerLabels.join(", ") : "-";
  return [
    `Code:        ${task.code ?? "-"}`,
    `ID:          ${task.id}`,
    `Project:     ${task.projectId}`,
    `Title:       ${task.title}`,
    `Status:      ${task.status}`,
    `Priority:    ${task.priority ?? "-"}`,
    `Due Date:    ${task.dueDate ?? "-"}`,
    `Labels:      ${task.labels?.join(", ") ?? "-"}`,
    `Needs human: ${task.needsHuman ?? "-"}`,
    `Approval:    ${approval}`,
    `Blocked by:  ${blocked}`,
    `Created:     ${task.createdAt}`,
    `Updated:     ${task.updatedAt}`,
  ];
}

function formatTaskDetails(
  task: Task & { readonly code?: string },
  comments: readonly Comment[],
  dependencies: { readonly dependsOn: readonly TaskLinkSummary[]; readonly dependents: readonly TaskLinkSummary[] },
  blockerLabels: readonly string[],
): string {
  const checklistHeader = `Checklist:${task.checklist ? ` ${progressLabel(task)}` : ""}`;
  const commentsHeader = `Comments:${comments.length > 0 ? ` ${String(comments.length)}` : ""}`;
  return [
    ...formatTaskMetadataLines(task, blockerLabels),
    "",
    "Description:",
    task.description || "(none)",
    "",
    checklistHeader,
    formatChecklist(task.checklist),
    "",
    "Depends on:",
    formatLinks(dependencies.dependsOn),
    "",
    "Blocks:",
    formatLinks(dependencies.dependents),
    "",
    commentsHeader,
    formatComments(comments),
  ].join("\n");
}

function registerTaskListCommand(tasks: Command, getStorage: () => Promise<StorageProvider>, homedir: string): void {
  tasks
    .command("list")
    .description("List tasks (optionally filtered by project)")
    .option("-p, --project <id>", "Project ID or key (defaults to linked .bitig project)")
    .option("--needs-human", "Only tasks waiting on a person")
    .option("--awaiting-approval", "Only tasks an agent or webhook created that wait for your approval")
    .option("--json", "Output JSON")
    .action(async (options: ListTaskOptions) => {
      const storage = await getStorage();
      const pId = await resolveProjectId(storage, homedir, options.project);
      const found = await storage.getTasks(pId !== undefined ? { projectId: pId } : undefined);
      const projects = await storage.getProjects();
      // Dependencies may sit in another project, so blockers are looked up among all tasks.
      const all = pId === undefined ? found : await storage.getTasks();
      const codedById = new Map(withTaskCodes(all, projects).map((t) => [t.id, t]));
      const list = withTaskCodes(
        found.filter((t) => matchesListFilter(t, options)),
        projects,
      ).map((t): ListedTask => {
        const blockers = blockingTasks(t, codedById).map((b) => label(b));
        return blockers.length > 0 ? { ...t, blockedBy: blockers } : t;
      });
      const width = Math.max(4, ...list.map((t) => label(t).length));
      const output = formatOutput(
        list,
        () => formatTaskListPlain(list),
        () => formatTaskListTable(list, width),
        options,
      );
      if (output !== "") console.log(output);
    });
}

function registerTaskShowCommand(tasks: Command, getStorage: () => Promise<StorageProvider>): void {
  tasks
    .command("show <id>")
    .description("Show task details (by ID or ticket code, e.g. BIT-12)")
    .option("--json", "Output JSON")
    .action(async (ref: string, options: { json?: boolean }) => {
      const storage = await getStorage();
      const found = await storage.getTask(await resolveTaskRef(storage, ref));
      if (found === null) {
        throw new Error(`Task ${ref} not found`);
      }
      const task = await withCode(storage, found);
      const comments = await storage.getComments(task.id);
      const dependencies = dependencyLinks(task, await storage.getTasks(), await storage.getProjects());
      const blockerLabels = dependencies.dependsOn
        .filter((t) => t.status !== "done" && t.status !== "archived")
        .map((t) => t.code ?? t.id);

      const output = formatOutput(
        {
          ...task,
          comments,
          ...dependencies,
          ...(blockerLabels.length > 0 ? { blockedBy: blockerLabels } : {}),
        },
        () => formatTaskDetails(task, comments, dependencies, blockerLabels),
        undefined,
        options,
      );
      console.log(output);
    });
}

export function registerTaskReadCommands(
  tasks: Command,
  getStorage: () => Promise<StorageProvider>,
  homedir: string,
): void {
  registerTaskListCommand(tasks, getStorage, homedir);
  registerTaskShowCommand(tasks, getStorage);
}
