import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  backfillTicketCodes,
  checkNewTaskStatus,
  resolveProjectRef,
  resolveTaskRef,
  resolveTaskRefs,
  type StorageProvider,
  type TaskPriority,
  type TaskStatus,
} from "@bitig/core";
import type { Command } from "commander";
import { readFromEditor, readStdin } from "../../io/input";
import { formatOutput } from "../../io/output";
import {
  DEPENDS_ON_OPTION,
  OVERRIDE_BLOCKED_DESCRIPTION,
  OVERRIDE_BLOCKED_OPTION,
  label,
  resolveProjectId,
  splitRefs,
  statusChangeOptions,
  withCode,
} from "./helpers";

interface AddTaskOptions {
  project?: string;
  description?: string;
  edit?: boolean;
  status?: string;
  priority?: string;
  due?: string;
  labels?: string;
  order?: number;
  needsHuman?: string;
  dependsOn?: string;
  json?: boolean;
}

interface UpdateTaskOptions {
  title?: string;
  project?: string;
  description?: string;
  edit?: boolean;
  status?: string;
  priority?: string;
  due?: string;
  labels?: string;
  order?: number;
  needsHuman?: string;
  clearNeedsHuman?: boolean;
  dependsOn?: string;
  clearDependsOn?: boolean;
  overrideBlocked?: boolean;
  json?: boolean;
}

async function resolveAddDescription(raw: string | undefined, edit: boolean | undefined): Promise<string> {
  if (raw === "-") return readStdin();
  const base = raw ?? "";
  return edit ? readFromEditor(base) : base;
}

async function resolveUpdateDescription(
  storage: StorageProvider,
  id: string,
  options: UpdateTaskOptions,
): Promise<string | undefined> {
  if (options.description === "-") return readStdin();
  if (options.edit) {
    const current = await storage.getTask(id);
    return readFromEditor(current?.description ?? "");
  }
  return options.description;
}

function validateUpdateFlags(options: UpdateTaskOptions): void {
  if (options.needsHuman !== undefined && options.clearNeedsHuman === true) {
    throw new Error("Use either --needs-human or --clear-needs-human, not both");
  }
  if (options.dependsOn !== undefined && options.clearDependsOn === true) {
    throw new Error("Use either --depends-on or --clear-depends-on, not both");
  }
}

async function resolveUpdateDependencies(
  storage: StorageProvider,
  options: UpdateTaskOptions,
): Promise<string[] | null | undefined> {
  const resolved =
    options.dependsOn === undefined ? undefined : await resolveTaskRefs(storage, splitRefs(options.dependsOn));
  return options.clearDependsOn === true || resolved?.length === 0 ? null : resolved;
}

function parseLabels(raw: string | undefined): string[] | undefined {
  return raw !== undefined ? raw.split(",").map((s) => s.trim()) : undefined;
}

async function runUpdateTaskAction(
  getStorage: () => Promise<StorageProvider>,
  ref: string,
  options: UpdateTaskOptions,
): Promise<void> {
  validateUpdateFlags(options);
  const storage = await getStorage();
  const id = await resolveTaskRef(storage, ref);
  const description = await resolveUpdateDescription(storage, id, options);
  const projectId = options.project === undefined ? undefined : await resolveProjectRef(storage, options.project);
  const status = options.status as TaskStatus | undefined;
  const dependsOn = await resolveUpdateDependencies(storage, options);
  const opts = await statusChangeOptions({
    storage,
    id,
    status,
    context: "updateTask",
    overrideBlocked: options.overrideBlocked,
    dependsOn,
  });
  const saved = await storage.updateTask(
    id,
    {
      title: options.title,
      projectId,
      description,
      status,
      priority: options.priority as TaskPriority | undefined,
      dueDate: options.due,
      labels: parseLabels(options.labels),
      order: options.order,
      needsHuman: options.clearNeedsHuman === true ? null : options.needsHuman,
      dependsOn,
    },
    opts,
  );
  const updated = await withCode(storage, saved);
  const output = formatOutput(
    updated,
    () => `${updated.id}\t${updated.title}\t${updated.code ?? ""}`,
    () => `Updated task ${label(updated)} '${updated.title}'`,
    options,
  );
  console.log(output);
}

function registerAddCommand(tasks: Command, getStorage: () => Promise<StorageProvider>, homedir: string): void {
  tasks
    .command("add <title>")
    .description("Add a task")
    .option("-p, --project <id>", "Project ID or key (defaults to linked .bitig project)")
    .option("-d, --description <desc>", "Task description (use '-' for stdin)")
    .option("-e, --edit", "Open editor to compose description")
    .option("-s, --status <status>", `Initial status (${TASK_STATUSES.join(", ")})`)
    .option("--priority <priority>", `Priority (${TASK_PRIORITIES.join(", ")})`)
    .option("--due <date>", "Due date (YYYY-MM-DD)")
    .option("--labels <labels>", "Comma-separated labels")
    .option("--order <num>", "Sort order number", parseFloat)
    .option("--needs-human <reason>", "Flag the task as waiting on a person, saying what it needs")
    .option(DEPENDS_ON_OPTION, "Comma-separated tasks (IDs or codes, e.g. BIT-63,BIT-62) it waits on")
    .option("--json", "Output JSON")
    .action(async (title: string, options: AddTaskOptions) => {
      const storage = await getStorage();
      const projectId = await resolveProjectId(storage, homedir, options.project);
      if (projectId === undefined) {
        throw new Error("Project ID is required. Pass --project <id> or run 'bitig init' in your workspace.");
      }
      const description = await resolveAddDescription(options.description, options.edit);
      const status = options.status as TaskStatus | undefined;
      const dependsOn =
        options.dependsOn === undefined ? [] : await resolveTaskRefs(storage, splitRefs(options.dependsOn));
      await checkNewTaskStatus(storage, { status, dependsOn }, "saveTask");
      const saved = await storage.saveTask({
        projectId,
        title,
        description,
        status,
        ...(dependsOn.length > 0 ? { dependsOn } : {}),
        priority: options.priority as TaskPriority | undefined,
        dueDate: options.due,
        labels: parseLabels(options.labels),
        order: options.order,
        needsHuman: options.needsHuman,
      });
      const created = await withCode(storage, saved);
      const output = formatOutput(
        created,
        () => `${created.id}\t${created.title}\t${created.code ?? ""}`,
        () => `Created task ${label(created)} '${created.title}'`,
        options,
      );
      console.log(output);
    });
}

function registerUpdateCommand(tasks: Command, getStorage: () => Promise<StorageProvider>): void {
  tasks
    .command("update <id>")
    .description("Update a task (by ID or ticket code)")
    .option("-t, --title <title>", "New task title")
    .option("-p, --project <id>", "Move task to another project (ID or key); it gets a new code there")
    .option("-d, --description <desc>", "New description (use '-' for stdin)")
    .option("-e, --edit", "Open editor to edit description")
    .option("-s, --status <status>", `Status (${TASK_STATUSES.join(", ")})`)
    .option("--priority <priority>", `Priority (${TASK_PRIORITIES.join(", ")})`)
    .option("--due <date>", "Due date (YYYY-MM-DD)")
    .option("--labels <labels>", "Comma-separated labels")
    .option("--order <num>", "Sort order", parseFloat)
    .option("--needs-human <reason>", "Flag the task as waiting on a person, saying what it needs")
    .option("--clear-needs-human", "Clear the flag once the person has answered")
    .option(DEPENDS_ON_OPTION, "Replace the tasks it waits on (comma-separated IDs or codes)")
    .option("--clear-depends-on", "Remove all of its dependencies")
    .option(OVERRIDE_BLOCKED_OPTION, OVERRIDE_BLOCKED_DESCRIPTION)
    .option("--json", "Output JSON")
    .action(async (ref: string, options: UpdateTaskOptions) => {
      await runUpdateTaskAction(getStorage, ref, options);
    });
}

function registerLifecycleCommands(tasks: Command, getStorage: () => Promise<StorageProvider>): void {
  tasks
    .command("approve <id>")
    .description("Approve a task an agent or webhook created, by ID or ticket code")
    .option("--json", "Output JSON")
    .action(async (ref: string, options: { json?: boolean }) => {
      const storage = await getStorage();
      const id = await resolveTaskRef(storage, ref);
      const current = await storage.getTask(id);
      if (current === null) {
        throw new Error(`Task ${ref} not found`);
      }
      // Approving twice is a no-op rather than an error, so scripts can re-run it.
      const saved =
        current.pendingApproval === true ? await storage.updateTask(id, { pendingApproval: null }) : current;
      const approved = await withCode(storage, saved);
      const output = formatOutput(
        approved,
        () => `${approved.id}\t${approved.status}`,
        () => `Approved task ${label(approved)} '${approved.title}'`,
        options,
      );
      console.log(output);
    });

  tasks
    .command("done <id>")
    .description("Mark task as completed (done), by ID or ticket code")
    .option(OVERRIDE_BLOCKED_OPTION, OVERRIDE_BLOCKED_DESCRIPTION)
    .option("--json", "Output JSON")
    .action(async (ref: string, options: { overrideBlocked?: boolean; json?: boolean }) => {
      const storage = await getStorage();
      const id = await resolveTaskRef(storage, ref);
      const opts = await statusChangeOptions({
        storage,
        id,
        status: "done",
        context: "completeTask",
        overrideBlocked: options.overrideBlocked,
      });
      const completed = await withCode(storage, await storage.completeTask(id, opts));
      const output = formatOutput(
        completed,
        () => `${completed.id}\t${completed.status}`,
        () => `Completed task ${label(completed)} '${completed.title}'`,
        options,
      );
      console.log(output);
    });
}

function registerAdminCommands(tasks: Command, getStorage: () => Promise<StorageProvider>): void {
  tasks
    .command("delete <id>")
    .description("Permanently delete a task, by ID or ticket code")
    .option("--json", "Output JSON")
    .action(async (ref: string, options: { json?: boolean }) => {
      const storage = await getStorage();
      const id = await resolveTaskRef(storage, ref);
      await storage.deleteTask(id);
      const output = formatOutput({ deletedTaskId: id }, () => `Deleted task ${ref}`, undefined, options);
      console.log(output);
    });

  tasks
    .command("backfill-codes")
    .description("Give projects without a key one and number their tasks, oldest first (safe to rerun)")
    .option("--json", "Output JSON")
    .action(async (options: { json?: boolean }) => {
      const storage = await getStorage();
      const result = await backfillTicketCodes(storage);
      const output = formatOutput(
        { keyedProjects: result.projects, numberedTasks: result.tasks },
        () => `${String(result.projects)}\t${String(result.tasks)}`,
        () => `Keyed ${String(result.projects)} project(s) and numbered ${String(result.tasks)} task(s)`,
        options,
      );
      console.log(output);
    });
}

export function registerTaskWriteCommands(
  tasks: Command,
  getStorage: () => Promise<StorageProvider>,
  homedir: string,
): void {
  registerAddCommand(tasks, getStorage, homedir);
  registerUpdateCommand(tasks, getStorage);
  registerLifecycleCommands(tasks, getStorage);
  registerAdminCommands(tasks, getStorage);
}
