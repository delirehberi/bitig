/**
 * Shared contract suite for `StorageProvider` adapters.
 *
 * Usage from an adapter package:
 *
 *   runStorageContractSuite("D1Storage", async (runtime) => {
 *     const storage = new D1Storage(db, runtime);
 *     return { storage, dispose: () => resetDb(db) };
 *   });
 *
 * Adapters must pass the supplied `runtime` (clock + ID generator) through so
 * timestamps and ordering are deterministic.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decodeUtf8, encodeUtf8 } from "../domain/attachments";
import { NotFoundError, StorageError, ValidationError } from "../domain/errors";
import { AttachmentSchema, CommentSchema, ProjectSchema, TaskSchema, WebhookSchema } from "../domain/schemas";
import type { Project, Task } from "../domain/types";
import { DEFAULT_OVERRIDE_ACTOR, PROJECT_KINDS } from "../domain/constants";
import type { AbortSignalLike } from "../storage/abort";
import type { StorageProvider } from "../storage/provider";
import { createTestRuntime, type TestRuntime } from "./fixtures";
import { describeSourceThread } from "./source-thread";

export {
  TEST_EPOCH,
  createSequentialIdGenerator,
  createTestClock,
  createTestRuntime,
} from "./fixtures";
export type { TestClock, TestRuntime } from "./fixtures";

export interface StorageHarness {
  readonly storage: StorageProvider;
  /** Releases resources (connections, temp dirs) after each test. */
  readonly dispose?: () => Promise<void> | void;
  /** Set to `false` for adapters that explicitly reject binary attachments. */
  readonly supportsAttachments?: boolean;
}

export type StorageFactory = (runtime: TestRuntime) => Promise<StorageHarness> | StorageHarness;

/** A valid UUIDv7 that no sequential test ID generator will ever produce. */
const UNKNOWN_ID = "01940000-0000-7000-8fff-ffffffffffff";
const MALFORMED_ID = "../not-an-id";

class ContractAbortReason extends Error {
  constructor() {
    super("aborted by contract suite");
    this.name = "AbortError";
  }
}

/** An already-aborted signal; `core` has no DOM types, so it is built by hand. */
function abortedSignal(): { signal: AbortSignalLike; reason: ContractAbortReason } {
  const reason = new ContractAbortReason();
  return {
    reason,
    signal: {
      aborted: true,
      reason,
      throwIfAborted: () => {
        throw reason;
      },
    },
  };
}

export function runStorageContractSuite(name: string, factory: StorageFactory): void {
  describe(`StorageProvider contract: ${name}`, () => {
    let harness: StorageHarness;
    let storage: StorageProvider;
    let runtime: TestRuntime;

    beforeEach(async () => {
      runtime = createTestRuntime();
      harness = await factory(runtime);
      storage = harness.storage;
    });

    afterEach(async () => {
      await harness.dispose?.();
    });

    async function createProject(projectName = "Project"): Promise<Project> {
      return storage.createProject({ name: projectName });
    }

    describeSourceThread(() => storage);

    describe("projects", () => {
      it("starts empty", async () => {
        expect(await storage.getProjects()).toEqual([]);
        expect(await storage.getProject(UNKNOWN_ID)).toBeNull();
      });

      it("creates a project with defaults and reads it back", async () => {
        const project = await storage.createProject({ name: "  Bitig  " });
        expect(project).toMatchObject({ name: "Bitig", description: "", kind: "hobby" });
        expect(project.createdAt).toBe(project.updatedAt);
        expect(ProjectSchema.parse(project)).toEqual(project);
        expect(await storage.getProject(project.id)).toEqual(project);
        expect(await storage.getProjects()).toEqual([project]);
      });

      it.each(PROJECT_KINDS)("round-trips kind %s", async (kind) => {
        const project = await storage.createProject({ name: "p", kind });
        expect((await storage.getProject(project.id))?.kind).toBe(kind);
      });

      it("lists projects oldest first", async () => {
        const first = await createProject("first");
        const second = await createProject("second");
        expect((await storage.getProjects()).map((p) => p.id)).toEqual([first.id, second.id]);
      });

      it("updates fields, bumps updatedAt and keeps createdAt", async () => {
        const project = await createProject();
        const updated = await storage.updateProject(project.id, {
          name: "Renamed",
          description: "About",
          kind: "paid",
        });
        expect(updated).toMatchObject({
          id: project.id,
          name: "Renamed",
          description: "About",
          kind: "paid",
          createdAt: project.createdAt,
        });
        expect(Date.parse(updated.updatedAt)).toBeGreaterThan(Date.parse(project.updatedAt));
        expect(await storage.getProject(project.id)).toEqual(updated);
      });

      it("rejects invalid project input", async () => {
        const project = await createProject();
        await expect(storage.createProject({ name: "" })).rejects.toBeInstanceOf(ValidationError);
        await expect(
          storage.createProject({ name: "p", kind: "commercial" } as never),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.updateProject(project.id, {})).rejects.toBeInstanceOf(ValidationError);
        await expect(
          storage.updateProject(project.id, { kind: null } as never),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(await storage.getProjects()).toEqual([project]);
      });

      it("creates a project without resources by default", async () => {
        const project = await createProject();
        expect(project).not.toHaveProperty("resources");
        expect(project).not.toHaveProperty("archived");
        expect(project).not.toHaveProperty("runNotificationLevel");
      });

      it("persists and clears project runNotificationLevel", async () => {
        const created = await storage.createProject({ name: "Notified", runNotificationLevel: "milestones" });
        expect(created.runNotificationLevel).toBe("milestones");
        expect(await storage.getProject(created.id)).toEqual(created);

        const updated = await storage.updateProject(created.id, { runNotificationLevel: "silent" });
        expect(updated.runNotificationLevel).toBe("silent");
        expect(await storage.getProject(created.id)).toEqual(updated);

        const cleared = await storage.updateProject(created.id, { runNotificationLevel: null });
        expect(cleared).not.toHaveProperty("runNotificationLevel");
        expect(await storage.getProject(created.id)).toEqual(cleared);
      });

      it("archives and recovers a project", async () => {
        const project = await createProject();
        const archived = await storage.updateProject(project.id, { archived: true });
        expect(archived.archived).toBe(true);
        expect(await storage.getProject(project.id)).toEqual(archived);

        const renamed = await storage.updateProject(project.id, { name: "Still Archived" });
        expect(renamed.archived).toBe(true);

        const recovered = await storage.updateProject(project.id, { archived: false });
        expect(recovered).not.toHaveProperty("archived");
        expect(await storage.getProject(project.id)).toEqual(recovered);

        await storage.updateProject(project.id, { archived: true });
        const clearedWithNull = await storage.updateProject(project.id, { archived: null });
        expect(clearedWithNull).not.toHaveProperty("archived");
        expect(await storage.getProject(project.id)).toEqual(clearedWithNull);
      });

      it("round-trips resources in order", async () => {
        const resources = [
          { type: "repository", label: "GitHub", url: "https://github.com/acme/bitig" },
          { type: "issue_tracker", label: "Jira", url: "https://acme.atlassian.net/browse/BIT" },
          { type: "design", label: "Figma", url: "https://www.figma.com/design/abc/Bitig?node-id=1-2" },
        ] as const;
        const project = await storage.createProject({ name: "p", resources: [...resources] });
        expect(project.resources).toEqual(resources);
        expect(await storage.getProject(project.id)).toEqual(project);
        expect(await storage.getProjects()).toEqual([project]);
      });

      it("edits resources as a whole and clears them with null or []", async () => {
        const project = await storage.createProject({
          name: "p",
          resources: [{ type: "other", label: "Wiki", url: "https://wiki.example.com" }],
        });

        const edited = await storage.updateProject(project.id, {
          resources: [
            { type: "documentation", label: "Docs", url: "https://docs.example.com" },
            { type: "other", label: "Wiki (old)", url: "https://wiki.example.com" },
          ],
        });
        expect(edited.resources?.map((r) => r.label)).toEqual(["Docs", "Wiki (old)"]);
        expect(await storage.getProject(project.id)).toEqual(edited);

        const renamed = await storage.updateProject(project.id, { name: "Renamed" });
        expect(renamed.resources).toEqual(edited.resources);

        const emptied = await storage.updateProject(project.id, { resources: [] });
        expect(emptied).not.toHaveProperty("resources");
        expect(await storage.getProject(project.id)).toEqual(emptied);

        await storage.updateProject(project.id, {
          resources: [{ type: "other", label: "x", url: "https://x.example.com" }],
        });
        const cleared = await storage.updateProject(project.id, { resources: null });
        expect(cleared).not.toHaveProperty("resources");
        expect(await storage.getProject(project.id)).toEqual(cleared);
      });

      it("rejects invalid resources", async () => {
        const invalid = [
          { type: "other", label: "x", url: "javascript:alert(1)" },
          { type: "other", label: "x", url: "file:///etc/passwd" },
          { type: "other", label: "x", url: "not a url" },
          { type: "other", label: " ", url: "https://example.com" },
          { type: "chat", label: "x", url: "https://example.com" },
          { type: "other", label: "x" },
        ];
        for (const resource of invalid) {
          await expect(
            storage.createProject({ name: "p", resources: [resource] as never }),
          ).rejects.toBeInstanceOf(ValidationError);
        }
        expect(await storage.getProjects()).toEqual([]);
      });

      it("rejects malformed IDs", async () => {
        await expect(storage.getProject(MALFORMED_ID)).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.deleteProject(MALFORMED_ID)).rejects.toBeInstanceOf(ValidationError);
      });

      it("throws NotFoundError when mutating a missing project", async () => {
        await expect(storage.updateProject(UNKNOWN_ID, { name: "x" })).rejects.toBeInstanceOf(
          NotFoundError,
        );
        await expect(storage.deleteProject(UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
      });
    });

    describe("tasks", () => {
      it("starts empty", async () => {
        expect(await storage.getTasks()).toEqual([]);
        expect(await storage.getTask(UNKNOWN_ID)).toBeNull();
      });

      it("creates a task with defaults and reads it back", async () => {
        const project = await createProject();
        const task = await storage.saveTask({ projectId: project.id, title: "Write tests" });
        expect(task).toMatchObject({
          projectId: project.id,
          title: "Write tests",
          description: "",
          status: "todo",
          isPublic: false,
        });
        expect(task).not.toHaveProperty("dueDate");
        expect(task).not.toHaveProperty("priority");
        expect(task).not.toHaveProperty("labels");
        expect(task).not.toHaveProperty("order");
        expect(task).not.toHaveProperty("checklist");
        expect(task).not.toHaveProperty("needsHuman");
        expect(task).not.toHaveProperty("pendingApproval");
        expect(task).not.toHaveProperty("dependsOn");
        expect(TaskSchema.parse(task)).toEqual(task);
        expect(await storage.getTask(task.id)).toEqual(task);
      });

      it("round-trips every optional field", async () => {
        const project = await createProject();
        const task = await storage.saveTask({
          projectId: project.id,
          title: "Full",
          description: "Body",
          status: "in_progress",
          isPublic: true,
          dueDate: "2026-12-31",
          priority: "trivial",
          labels: ["a", "b"],
          order: 1.5,
          checklist: [
            { text: "First", done: true },
            { text: "Second", done: false },
          ],
          needsHuman: "Pick a pricing tier",
          pendingApproval: true,
          runNotificationLevel: "milestones",
        });
        expect(await storage.getTask(task.id)).toEqual(task);
        expect(task).toMatchObject({
          dueDate: "2026-12-31",
          priority: "trivial",
          labels: ["a", "b"],
          order: 1.5,
          checklist: [
            { text: "First", done: true },
            { text: "Second", done: false },
          ],
          needsHuman: "Pick a pricing tier",
          pendingApproval: true,
          runNotificationLevel: "milestones",
          isPublic: true,
          status: "in_progress",
        });
      });

      it("persists and clears task runNotificationLevel", async () => {
        const project = await createProject();
        const task = await storage.saveTask({ projectId: project.id, title: "Notify", runNotificationLevel: "silent" });
        expect(task.runNotificationLevel).toBe("silent");
        expect(await storage.getTask(task.id)).toEqual(task);

        const updated = await storage.updateTask(task.id, { runNotificationLevel: "milestones" });
        expect(updated.runNotificationLevel).toBe("milestones");
        expect(await storage.getTask(task.id)).toEqual(updated);

        const cleared = await storage.updateTask(task.id, { runNotificationLevel: null });
        expect(cleared).not.toHaveProperty("runNotificationLevel");
        expect(await storage.getTask(task.id)).toEqual(cleared);
      });

      it("requires an existing project", async () => {
        await expect(storage.saveTask({ projectId: UNKNOWN_ID, title: "t" })).rejects.toBeInstanceOf(
          NotFoundError,
        );
        expect(await storage.getTasks()).toEqual([]);
      });

      it("rejects invalid task input", async () => {
        const project = await createProject();
        const task = await storage.saveTask({ projectId: project.id, title: "t" });
        await expect(storage.saveTask({ projectId: project.id, title: " " })).rejects.toBeInstanceOf(
          ValidationError,
        );
        await expect(
          storage.saveTask({ projectId: project.id, title: "t", dueDate: "2026-02-30" }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.updateTask(task.id, {})).rejects.toBeInstanceOf(ValidationError);
        await expect(
          storage.updateTask(task.id, { title: null } as never),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.getTask(MALFORMED_ID)).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.getTasks({ projectId: MALFORMED_ID })).rejects.toBeInstanceOf(
          ValidationError,
        );
        expect(await storage.getTasks()).toEqual([task]);
      });

      it.each(["todo", "in_progress", "done", "archived"] as const)("persists moving %s back to Backlog and approving again", async (status) => {
        const project = await createProject();
        const blocker = await storage.saveTask({ projectId: project.id, title: "Dependency" });
        const task = await storage.saveTask({ projectId: project.id, title: "Return to Backlog", status });
        const updated = await storage.updateTask(task.id, { pendingApproval: true, order: 4, dependsOn: [blocker.id] });
        expect(updated).toMatchObject({ status: "todo", pendingApproval: true, order: 4, dependsOn: [blocker.id] });
        expect(updated).not.toHaveProperty("startedAt");
        expect(updated).not.toHaveProperty("completedAt");
        expect(await storage.getTask(task.id)).toEqual(updated);
        expect((await storage.getTasks({ projectId: project.id })).find((candidate) => candidate.id === task.id)).toEqual(updated);
        const approved = await storage.updateTask(task.id, { pendingApproval: null });
        expect(approved.status).toBe("todo");
        expect(approved).not.toHaveProperty("pendingApproval");
        expect(await storage.getTask(task.id)).toEqual(approved);
      });

      it("patches fields, clears with null and bumps updatedAt", async () => {
        const project = await createProject();
        const task = await storage.saveTask({
          projectId: project.id,
          title: "t",
          dueDate: "2026-12-31",
          priority: "high",
          labels: ["x"],
          order: 3,
        });
        const updated = await storage.updateTask(task.id, {
          title: "Renamed",
          dueDate: null,
          labels: null,
          priority: "urgent",
        });
        expect(updated).toMatchObject({
          id: task.id,
          title: "Renamed",
          priority: "urgent",
          order: 3,
          createdAt: task.createdAt,
        });
        expect(updated).not.toHaveProperty("dueDate");
        expect(updated).not.toHaveProperty("labels");
        expect(Date.parse(updated.updatedAt)).toBeGreaterThan(Date.parse(task.updatedAt));
        expect(await storage.getTask(task.id)).toEqual(updated);
      });

      it("reorders without touching updatedAt, updatedBy or activity", async () => {
        const project = await createProject();
        const task = await storage.saveTask({ projectId: project.id, title: "t", order: 1 });
        const edited = await storage.updateTask(task.id, { title: "Edited" }, { actor: "claude" });
        const moved = await storage.updateTask(edited.id, { order: 2 }, { actor: "antigravity" });
        expect(moved).toEqual({ ...edited, order: 2 });
        const movedAgain = await storage.updateTask(edited.id, { order: 3 });
        expect(movedAgain).toEqual({ ...edited, order: 3 });
        expect(await storage.getTask(task.id)).toEqual(movedAgain);
      });

      it("edits the checklist as a whole and keeps item order", async () => {
        const project = await createProject();
        const task = await storage.saveTask({
          projectId: project.id,
          title: "t",
          checklist: [
            { text: "a", done: false },
            { text: "b", done: false },
          ],
        });

        // Check, rename, reorder and add in one replacement
        const edited = await storage.updateTask(task.id, {
          checklist: [
            { text: "c", done: false },
            { text: "b renamed", done: true },
            { text: "a", done: false },
          ],
        });
        expect(edited.checklist).toEqual([
          { text: "c", done: false },
          { text: "b renamed", done: true, completedAt: edited.updatedAt },
          { text: "a", done: false },
        ]);
        expect(await storage.getTask(task.id)).toEqual(edited);

        // Other patches leave it alone
        const retitled = await storage.updateTask(task.id, { title: "Retitled" });
        expect(retitled.checklist).toEqual(edited.checklist);

        // An empty list removes it, like null
        const emptied = await storage.updateTask(task.id, { checklist: [] });
        expect(emptied).not.toHaveProperty("checklist");
        expect(await storage.getTask(task.id)).toEqual(emptied);

        const restored = await storage.updateTask(task.id, { checklist: [{ text: "x", done: true }] });
        const cleared = await storage.updateTask(restored.id, { checklist: null });
        expect(cleared).not.toHaveProperty("checklist");
        expect(await storage.getTask(task.id)).toEqual(cleared);
      });

      it("stores an empty checklist as none", async () => {
        const project = await createProject();
        const task = await storage.saveTask({ projectId: project.id, title: "t", checklist: [] });
        expect(task).not.toHaveProperty("checklist");
        expect(await storage.getTask(task.id)).toEqual(task);
      });

      it("rejects invalid checklist items", async () => {
        const project = await createProject();
        await expect(
          storage.saveTask({ projectId: project.id, title: "t", checklist: [{ text: " ", done: false }] }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
          storage.saveTask({
            projectId: project.id,
            title: "t",
            checklist: [{ text: "x" }] as never,
          }),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(await storage.getTasks()).toEqual([]);
      });

      it("flags a task as needing a human and clears the flag", async () => {
        const project = await createProject();
        const task = await storage.saveTask({ projectId: project.id, title: "t" });

        const flagged = await storage.updateTask(task.id, { needsHuman: "  Approve the schema change  " });
        expect(flagged.needsHuman).toBe("Approve the schema change");
        expect(await storage.getTask(task.id)).toEqual(flagged);

        // Other edits keep the flag
        const retitled = await storage.updateTask(task.id, { title: "renamed" });
        expect(retitled.needsHuman).toBe("Approve the schema change");

        const cleared = await storage.updateTask(task.id, { needsHuman: null });
        expect(cleared).not.toHaveProperty("needsHuman");
        expect(await storage.getTask(task.id)).toEqual(cleared);
      });

      it("keeps a task pending approval until a patch approves it", async () => {
        const project = await createProject();
        const task = await storage.saveTask({ projectId: project.id, title: "t", pendingApproval: true });
        expect(task.pendingApproval).toBe(true);
        expect(await storage.getTask(task.id)).toEqual(task);

        // Other edits and completion keep the flag
        const retitled = await storage.updateTask(task.id, { title: "renamed" });
        expect(retitled.pendingApproval).toBe(true);
        const completed = await storage.completeTask(task.id);
        expect(completed.pendingApproval).toBe(true);

        const approved = await storage.updateTask(task.id, { pendingApproval: null });
        expect(approved).not.toHaveProperty("pendingApproval");
        expect(await storage.getTask(task.id)).toEqual(approved);
      });

      it("rejects false instead of silently clearing pending approval", async () => {
        const project = await createProject();
        const task = await storage.saveTask({ projectId: project.id, title: "t" });
        await expect(
          storage.updateTask(task.id, { pendingApproval: false } as never),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(await storage.getTask(task.id)).toEqual(task);
      });

      it("rejects a blank needs-human reason", async () => {
        const project = await createProject();
        await expect(
          storage.saveTask({ projectId: project.id, title: "t", needsHuman: "   " }),
        ).rejects.toBeInstanceOf(ValidationError);
        expect(await storage.getTasks()).toEqual([]);
      });

      it("filters by project", async () => {
        const a = await createProject("a");
        const b = await createProject("b");
        const taskA = await storage.saveTask({ projectId: a.id, title: "a" });
        const taskB = await storage.saveTask({ projectId: b.id, title: "b" });
        expect(await storage.getTasks({ projectId: a.id })).toEqual([taskA]);
        expect(await storage.getTasks({ projectId: b.id })).toEqual([taskB]);
        expect(await storage.getTasks({ projectId: UNKNOWN_ID })).toEqual([]);
        expect(await storage.getTasks()).toEqual([taskA, taskB]);
        expect(await storage.getTasks({})).toEqual([taskA, taskB]);
      });

      it("returns tasks in canonical order", async () => {
        const project = await createProject();
        const save = (title: string, order?: number): Promise<Task> =>
          storage.saveTask(
            order === undefined
              ? { projectId: project.id, title }
              : { projectId: project.id, title, order },
          );
        const unsetFirst = await save("unset-first");
        const three = await save("three", 3);
        const unsetSecond = await save("unset-second");
        const one = await save("one", 1);
        const negative = await save("negative", -2);
        expect((await storage.getTasks()).map((t) => t.title)).toEqual(
          [negative, one, three, unsetFirst, unsetSecond].map((t) => t.title),
        );
      });

      it("moves a task to another existing project", async () => {
        const a = await createProject("a");
        const b = await createProject("b");
        const task = await storage.saveTask({ projectId: a.id, title: "t" });
        const moved = await storage.updateTask(task.id, { projectId: b.id });
        expect(moved.projectId).toBe(b.id);
        expect(await storage.getTasks({ projectId: a.id })).toEqual([]);
        expect(await storage.getTasks({ projectId: b.id })).toEqual([moved]);
      });

      it("refuses to move a task to a missing project", async () => {
        const project = await createProject();
        const task = await storage.saveTask({ projectId: project.id, title: "t" });
        await expect(storage.updateTask(task.id, { projectId: UNKNOWN_ID })).rejects.toBeInstanceOf(
          NotFoundError,
        );
        expect(await storage.getTask(task.id)).toEqual(task);
      });

      it("deletes a task", async () => {
        const project = await createProject();
        const keep = await storage.saveTask({ projectId: project.id, title: "keep" });
        const drop = await storage.saveTask({ projectId: project.id, title: "drop" });
        await storage.deleteTask(drop.id);
        expect(await storage.getTask(drop.id)).toBeNull();
        expect(await storage.getTasks()).toEqual([keep]);
      });

      it("throws NotFoundError when mutating a missing task", async () => {
        await expect(storage.updateTask(UNKNOWN_ID, { title: "x" })).rejects.toBeInstanceOf(
          NotFoundError,
        );
        await expect(storage.deleteTask(UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
      });
    });

    describe("completeTask", () => {
      it("marks a task done", async () => {
        const project = await createProject();
        const task = await storage.saveTask({ projectId: project.id, title: "t" });
        const done = await storage.completeTask(task.id);
        expect(done.status).toBe("done");
        expect(Date.parse(done.updatedAt)).toBeGreaterThan(Date.parse(task.updatedAt));
        expect(await storage.getTask(task.id)).toEqual(done);
      });

      it("is idempotent", async () => {
        const project = await createProject();
        const task = await storage.saveTask({ projectId: project.id, title: "t" });
        const done = await storage.completeTask(task.id);
        expect(await storage.completeTask(task.id)).toEqual(done);
        expect(await storage.getTask(task.id)).toEqual(done);
      });

      it("completes archived tasks", async () => {
        const project = await createProject();
        const task = await storage.saveTask({
          projectId: project.id,
          title: "t",
          status: "archived",
        });
        expect((await storage.completeTask(task.id)).status).toBe("done");
      });

      it("tracks startedAt, completedAt, and subtask timestamps across status transitions", async () => {
        const project = await createProject();
        const created = await storage.saveTask({
          projectId: project.id,
          title: "Timed task",
          checklist: [
            { text: "Step 1", done: false },
            { text: "Step 2", done: false },
          ],
        });
        expect(created).not.toHaveProperty("startedAt");
        expect(created).not.toHaveProperty("completedAt");

        const started = await storage.updateTask(created.id, { status: "in_progress" });
        expect(started.startedAt).toBe(started.updatedAt);
        expect(started).not.toHaveProperty("completedAt");
        expect(await storage.getTask(created.id)).toEqual(started);

        const step1Done = await storage.updateTask(created.id, {
          checklist: [
            { text: "Step 1", done: true },
            { text: "Step 2", done: false },
          ],
        });
        expect(step1Done.checklist?.[0]?.completedAt).toBe(step1Done.updatedAt);
        expect(step1Done.checklist?.[1]).not.toHaveProperty("completedAt");

        const completed = await storage.completeTask(created.id);
        expect(completed.startedAt).toBe(started.startedAt);
        expect(completed.completedAt).toBe(completed.updatedAt);
        expect(await storage.getTask(created.id)).toEqual(completed);

        const archived = await storage.updateTask(created.id, { status: "archived" });
        expect(archived.startedAt).toBe(started.startedAt);
        expect(archived.completedAt).toBe(completed.completedAt);
        expect(await storage.getTask(created.id)).toEqual(archived);
      });

      it("records LLM actor attribution and chronological activity across task lifecycle", async () => {
        const project = await createProject();
        const created = await storage.saveTask(
          {
            projectId: project.id,
            title: "Attributed task",
          },
          { actor: " claude " },
        );
        expect(created.createdBy).toBe("claude");
        expect(created.updatedBy).toBe("claude");
        expect(created).not.toHaveProperty("startedBy");
        expect(created).not.toHaveProperty("completedBy");
        expect(created.activity).toEqual([
          {
            action: "created",
            actor: "claude",
            timestamp: created.createdAt,
            toStatus: "todo",
          },
        ]);

        const started = await storage.updateTask(
          created.id,
          { status: "in_progress" },
          { actor: "antigravity" },
        );
        expect(started.createdBy).toBe("claude");
        expect(started.startedBy).toBe("antigravity");
        expect(started.updatedBy).toBe("antigravity");
        expect(started).not.toHaveProperty("completedBy");
        expect(started.activity).toEqual([
          ...(created.activity ?? []),
          {
            action: "status_changed",
            actor: "antigravity",
            timestamp: started.updatedAt,
            fromStatus: "todo",
            toStatus: "in_progress",
          },
        ]);
        expect(await storage.getTask(created.id)).toEqual(started);

        const editedByHuman = await storage.updateTask(created.id, { title: "Edited by human" });
        expect(editedByHuman.createdBy).toBe("claude");
        expect(editedByHuman.startedBy).toBe("antigravity");
        expect(editedByHuman).not.toHaveProperty("updatedBy");
        expect(editedByHuman.activity).toEqual(started.activity);

        const completed = await storage.completeTask(created.id, { actor: "claude" });
        expect(completed.createdBy).toBe("claude");
        expect(completed.startedBy).toBe("antigravity");
        expect(completed.completedBy).toBe("claude");
        expect(completed.updatedBy).toBe("claude");
        expect(completed.activity).toEqual([
          ...(started.activity ?? []),
          {
            action: "completed",
            actor: "claude",
            timestamp: completed.updatedAt,
            fromStatus: "in_progress",
            toStatus: "done",
          },
        ]);
        expect(await storage.getTask(created.id)).toEqual(completed);
      });

      it("throws NotFoundError for a missing task", async () => {
        await expect(storage.completeTask(UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
      });
    });

    describe("deleteProject cascade", () => {
      it("removes the project's tasks and leaves others untouched", async () => {
        const doomed = await createProject("doomed");
        const survivor = await createProject("survivor");
        const doomedTask = await storage.saveTask({ projectId: doomed.id, title: "gone" });
        const survivorTask = await storage.saveTask({ projectId: survivor.id, title: "stays" });
        await storage.deleteProject(doomed.id);
        expect(await storage.getProject(doomed.id)).toBeNull();
        expect(await storage.getTask(doomedTask.id)).toBeNull();
        expect(await storage.getProjects()).toEqual([survivor]);
        expect(await storage.getTasks()).toEqual([survivorTask]);
      });
    });

    describe("dependencies", () => {
      it("round-trips dependsOn in order, edits it as a whole and clears it with null or []", async () => {
        const project = await createProject();
        const other = await createProject("Other");
        const a = await storage.saveTask({ projectId: project.id, title: "a" });
        const b = await storage.saveTask({ projectId: other.id, title: "b" });
        const c = await storage.saveTask({ projectId: project.id, title: "c", dependsOn: [b.id, a.id] });
        expect(c.dependsOn).toEqual([b.id, a.id]);
        expect(await storage.getTask(c.id)).toEqual(c);

        const edited = await storage.updateTask(c.id, { dependsOn: [a.id] });
        expect(edited.dependsOn).toEqual([a.id]);
        expect(await storage.getTask(c.id)).toEqual(edited);

        // Other edits, completion and a move keep the list
        const renamed = await storage.updateTask(c.id, { title: "renamed" });
        expect(renamed.dependsOn).toEqual([a.id]);
        const moved = await storage.updateTask(c.id, { projectId: other.id });
        expect(moved.dependsOn).toEqual([a.id]);
        // a finished first: the REST API behind ApiStorage refuses to complete a blocked task
        await storage.completeTask(a.id);
        const completed = await storage.completeTask(c.id);
        expect(completed.dependsOn).toEqual([a.id]);

        const cleared = await storage.updateTask(c.id, { dependsOn: null });
        expect(cleared).not.toHaveProperty("dependsOn");
        expect(await storage.getTask(c.id)).toEqual(cleared);

        await storage.updateTask(c.id, { dependsOn: [a.id] });
        const emptied = await storage.updateTask(c.id, { dependsOn: [] });
        expect(emptied).not.toHaveProperty("dependsOn");
        expect(await storage.getTask(c.id)).toEqual(emptied);

        const none = await storage.saveTask({ projectId: project.id, title: "d", dependsOn: [] });
        expect(none).not.toHaveProperty("dependsOn");
      });

      it("rejects duplicates, malformed IDs and unknown tasks", async () => {
        const project = await createProject();
        const a = await storage.saveTask({ projectId: project.id, title: "a" });
        const b = await storage.saveTask({ projectId: project.id, title: "b" });
        await expect(
          storage.saveTask({ projectId: project.id, title: "t", dependsOn: [a.id, a.id] }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
          storage.saveTask({ projectId: project.id, title: "t", dependsOn: [MALFORMED_ID] }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
          storage.saveTask({ projectId: project.id, title: "t", dependsOn: [UNKNOWN_ID] }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.updateTask(b.id, { dependsOn: [a.id, UNKNOWN_ID] })).rejects.toBeInstanceOf(
          ValidationError,
        );
        expect(await storage.getTasks()).toEqual([a, b]);
      });

      it("rejects a dependency on the task itself", async () => {
        const project = await createProject();
        const a = await storage.saveTask({ projectId: project.id, title: "a" });
        await expect(storage.updateTask(a.id, { dependsOn: [a.id] })).rejects.toBeInstanceOf(ValidationError);
        expect(await storage.getTask(a.id)).toEqual(a);
      });

      it("rejects a dependency that closes a cycle and names it", async () => {
        const project = await createProject();
        const a = await storage.saveTask({ projectId: project.id, title: "a" });
        const b = await storage.saveTask({ projectId: project.id, title: "b", dependsOn: [a.id] });
        const c = await storage.saveTask({ projectId: project.id, title: "c", dependsOn: [b.id] });

        await expect(storage.updateTask(a.id, { dependsOn: [b.id] })).rejects.toBeInstanceOf(ValidationError);
        const error: unknown = await storage.updateTask(a.id, { dependsOn: [c.id] }).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(ValidationError);
        expect((error as ValidationError).message).toContain(`${a.id} → ${c.id} → ${b.id} → ${a.id}`);
        expect(await storage.getTask(a.id)).toEqual(a);

        // A diamond is not a cycle
        const d = await storage.saveTask({ projectId: project.id, title: "d", dependsOn: [b.id, c.id] });
        expect(d.dependsOn).toEqual([b.id, c.id]);
      });

      it("removes a deleted task from other tasks' dependsOn without touching updatedAt", async () => {
        const project = await createProject();
        const a = await storage.saveTask({ projectId: project.id, title: "a" });
        const b = await storage.saveTask({ projectId: project.id, title: "b" });
        const c = await storage.saveTask({ projectId: project.id, title: "c", dependsOn: [a.id, b.id] });
        const d = await storage.saveTask({ projectId: project.id, title: "d", dependsOn: [a.id] });

        await storage.deleteTask(a.id);

        expect(await storage.getTask(c.id)).toEqual({ ...c, dependsOn: [b.id] });
        const after = await storage.getTask(d.id);
        expect(after).not.toHaveProperty("dependsOn");
        // toEqual ignores the undefined key, so this checks every other field, updatedAt included
        expect(after).toEqual({ ...d, dependsOn: undefined });
      });

      it("records a person's override of unfinished dependencies in the activity", async () => {
        const project = await createProject();
        const a = await storage.saveTask({ projectId: project.id, title: "a" });
        const b = await storage.saveTask({ projectId: project.id, title: "b", dependsOn: [a.id] });
        const blocker = `${project.key ?? ""}-${String(a.number)}`;

        // Not a status change: nothing is overridden
        const renamed = await storage.updateTask(b.id, { title: "renamed" }, { overrideBlockedBy: [blocker] });
        expect(renamed).not.toHaveProperty("activity");

        const started = await storage.updateTask(
          b.id,
          { status: "in_progress" },
          { actor: "emre", overrideBlockedBy: [blocker] },
        );
        expect(started.activity).toEqual([
          {
            action: "dependency_override",
            actor: "emre",
            timestamp: started.updatedAt,
            fromStatus: "todo",
            toStatus: "in_progress",
            blockedBy: [blocker],
          },
          {
            action: "status_changed",
            actor: "emre",
            timestamp: started.updatedAt,
            fromStatus: "todo",
            toStatus: "in_progress",
          },
        ]);
        expect(await storage.getTask(b.id)).toEqual(started);

        // Without an actor the override is still recorded, under a generic one
        const completed = await storage.completeTask(b.id, { overrideBlockedBy: [blocker] });
        expect(completed.activity).toEqual([
          ...(started.activity ?? []),
          {
            action: "dependency_override",
            actor: DEFAULT_OVERRIDE_ACTOR,
            timestamp: completed.updatedAt,
            fromStatus: "in_progress",
            toStatus: "done",
            blockedBy: [blocker],
          },
        ]);
        expect(await storage.getTask(b.id)).toEqual(completed);
      });

      it("removes a deleted project's tasks from dependencies in other projects", async () => {
        const doomed = await createProject("Doomed");
        const kept = await createProject("Kept");
        const a = await storage.saveTask({ projectId: doomed.id, title: "a" });
        const b = await storage.saveTask({ projectId: kept.id, title: "b" });
        const c = await storage.saveTask({ projectId: kept.id, title: "c", dependsOn: [a.id, b.id] });

        await storage.deleteProject(doomed.id);

        expect(await storage.getTask(c.id)).toEqual({ ...c, dependsOn: [b.id] });
      });
    });

    describe("containment", () => {
      it("round-trips parentId, preserves it on unrelated edits, reparents, and detaches with null", async () => {
        const project = await createProject();
        const parentA = await storage.saveTask({ projectId: project.id, title: "Parent A" });
        const parentB = await storage.saveTask({ projectId: project.id, title: "Parent B" });
        const child = await storage.saveTask({
          projectId: project.id,
          title: "Child",
          parentId: parentA.id,
        });

        expect(child.parentId).toBe(parentA.id);
        expect(TaskSchema.parse(child)).toEqual(child);
        expect(await storage.getTask(child.id)).toEqual(child);

        const renamed = await storage.updateTask(child.id, { title: "Child renamed" });
        expect(renamed.parentId).toBe(parentA.id);

        const reparented = await storage.updateTask(child.id, { parentId: parentB.id });
        expect(reparented.parentId).toBe(parentB.id);
        expect(await storage.getTask(child.id)).toEqual(reparented);

        const detached = await storage.updateTask(child.id, { parentId: null });
        expect(detached).not.toHaveProperty("parentId");
        expect(await storage.getTask(child.id)).toEqual(detached);
      });

      it("rejects self-parenting, unknown parents, cross-project parents, and containment cycles", async () => {
        const projectA = await createProject("A");
        const projectB = await createProject("B");
        const a = await storage.saveTask({ projectId: projectA.id, title: "a" });
        const b = await storage.saveTask({ projectId: projectA.id, title: "b", parentId: a.id });
        const c = await storage.saveTask({ projectId: projectA.id, title: "c", parentId: b.id });
        const foreign = await storage.saveTask({ projectId: projectB.id, title: "foreign" });

        await expect(
          storage.saveTask({ projectId: projectA.id, title: "bad", parentId: UNKNOWN_ID }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
          storage.saveTask({ projectId: projectA.id, title: "bad", parentId: MALFORMED_ID }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
          storage.saveTask({ projectId: projectA.id, title: "bad", parentId: foreign.id }),
        ).rejects.toBeInstanceOf(ValidationError);

        await expect(storage.updateTask(a.id, { parentId: a.id })).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.updateTask(a.id, { parentId: UNKNOWN_ID })).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.updateTask(a.id, { parentId: foreign.id })).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.updateTask(a.id, { parentId: b.id })).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.updateTask(a.id, { parentId: c.id })).rejects.toBeInstanceOf(ValidationError);

        expect(await storage.getTask(a.id)).toEqual(a);
        expect((await storage.getTask(b.id))?.parentId).toBe(a.id);
        expect((await storage.getTask(c.id))?.parentId).toBe(b.id);
      });

      it("rejects deleting a parent while children exist and allows delete after detaching", async () => {
        const project = await createProject();
        const parent = await storage.saveTask({ projectId: project.id, title: "Parent" });
        const child = await storage.saveTask({ projectId: project.id, title: "Child", parentId: parent.id });

        await expect(storage.deleteTask(parent.id)).rejects.toBeInstanceOf(ValidationError);
        expect(await storage.getTask(parent.id)).toEqual(parent);

        await storage.updateTask(child.id, { parentId: null });
        await storage.deleteTask(parent.id);
        expect(await storage.getTask(parent.id)).toBeNull();
        expect(await storage.getTask(child.id)).not.toBeNull();
      });

      it("rejects moving a task to another project while it has a parent or children", async () => {
        const projectA = await createProject("A");
        const projectB = await createProject("B");
        const parent = await storage.saveTask({ projectId: projectA.id, title: "Parent" });
        const child = await storage.saveTask({ projectId: projectA.id, title: "Child", parentId: parent.id });

        await expect(storage.updateTask(parent.id, { projectId: projectB.id })).rejects.toBeInstanceOf(
          ValidationError,
        );
        await expect(storage.updateTask(child.id, { projectId: projectB.id })).rejects.toBeInstanceOf(
          ValidationError,
        );
        expect((await storage.getTask(parent.id))?.projectId).toBe(projectA.id);
        expect((await storage.getTask(child.id))?.projectId).toBe(projectA.id);

        await storage.updateTask(child.id, { parentId: null });
        const movedChild = await storage.updateTask(child.id, { projectId: projectB.id });
        const movedParent = await storage.updateTask(parent.id, { projectId: projectB.id });
        expect(movedChild.projectId).toBe(projectB.id);
        expect(movedParent.projectId).toBe(projectB.id);
      });
    });

    describe("comments", () => {
      async function createTask(title = "t"): Promise<Task> {
        const project = await createProject();
        return storage.saveTask({ projectId: project.id, title });
      }

      it("starts with no comments, also for an unknown task", async () => {
        const task = await createTask();
        expect(await storage.getComments(task.id)).toEqual([]);
        expect(await storage.getComments(UNKNOWN_ID)).toEqual([]);
      });

      it("adds comments with defaults, lists them oldest first and touches the task", async () => {
        const task = await createTask();
        const first = await storage.addComment({ taskId: task.id, body: "  Which API key?  " });
        const second = await storage.addComment(
          {
            taskId: task.id,
            body: "Use the **staging** key.\n\n- one\n- two",
            authorType: "agent",
            author: " claude ",
          },
          { actor: "claude" },
        );
        expect(first).toMatchObject({ taskId: task.id, body: "Which API key?", authorType: "human" });
        expect(first).not.toHaveProperty("author");
        expect(second).toMatchObject({ authorType: "agent", author: "claude" });
        expect(CommentSchema.parse(first)).toEqual(first);
        expect(CommentSchema.parse(second)).toEqual(second);
        expect(await storage.getComments(task.id)).toEqual([first, second]);
        const touched = await storage.getTask(task.id);
        if (touched === null) throw new Error("commented task was not found");
        expect(touched).toMatchObject({
          ...task,
          updatedAt: touched.updatedAt,
          commentCount: 2,
          updatedBy: "claude",
        });
        expect(touched.activity?.at(-1)).toEqual({
          action: "updated",
          actor: "claude",
          timestamp: touched.updatedAt,
        });
        expect(touched.updatedAt > task.updatedAt).toBe(true);
        expect(await storage.getTasks({ projectId: task.projectId })).toEqual([touched]);
      });

      it("keeps each task's comments apart", async () => {
        const a = await createTask("a");
        const b = await createTask("b");
        const onA = await storage.addComment({ taskId: a.id, body: "on a" });
        const onB = await storage.addComment({ taskId: b.id, body: "on b" });
        expect(await storage.getComments(a.id)).toEqual([onA]);
        expect(await storage.getComments(b.id)).toEqual([onB]);
      });

      it("rejects invalid comments and comments on a missing task", async () => {
        const task = await createTask();
        await expect(storage.addComment({ taskId: task.id, body: "   " })).rejects.toBeInstanceOf(ValidationError);
        await expect(
          storage.addComment({ taskId: task.id, body: "x", authorType: "robot" } as never),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.addComment({ taskId: MALFORMED_ID, body: "x" })).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.getComments(MALFORMED_ID)).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.addComment({ taskId: UNKNOWN_ID, body: "x" })).rejects.toBeInstanceOf(NotFoundError);
        expect(await storage.getComments(task.id)).toEqual([]);
      });

      it("deletes one comment", async () => {
        const task = await createTask();
        const gone = await storage.addComment({ taskId: task.id, body: "gone" });
        const kept = await storage.addComment({ taskId: task.id, body: "kept" });
        const touched = await storage.getTask(task.id);
        if (touched === null) throw new Error("commented task was not found");
        const { commentCount: initialCommentCount, ...touchedWithoutComments } = touched;
        expect(initialCommentCount).toBe(2);
        await storage.deleteComment(gone.id);
        expect(await storage.getComments(task.id)).toEqual([kept]);
        expect(await storage.getTask(task.id)).toEqual({ ...touchedWithoutComments, commentCount: 1 });
        await storage.deleteComment(kept.id);
        expect(await storage.getTask(task.id)).toEqual(touchedWithoutComments);
        await expect(storage.deleteComment(gone.id)).rejects.toBeInstanceOf(NotFoundError);
        await expect(storage.deleteComment(UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
        await expect(storage.deleteComment(MALFORMED_ID)).rejects.toBeInstanceOf(ValidationError);
      });

      it("keeps comments on a task moved to another project", async () => {
        const task = await createTask();
        const comment = await storage.addComment({ taskId: task.id, body: "travels along" });
        const target = await createProject("target");
        await storage.updateTask(task.id, { projectId: target.id });
        expect(await storage.getComments(task.id)).toEqual([comment]);
      });

      it("deletes a task's comments with the task and a project's with the project", async () => {
        const project = await createProject("doomed");
        const doomed = await storage.saveTask({ projectId: project.id, title: "doomed" });
        const sibling = await storage.saveTask({ projectId: project.id, title: "sibling" });
        const survivor = await createTask("survivor");
        const doomedComment = await storage.addComment({ taskId: doomed.id, body: "gone with the task" });
        await storage.addComment({ taskId: sibling.id, body: "gone with the project" });
        const kept = await storage.addComment({ taskId: survivor.id, body: "kept" });

        await storage.deleteTask(doomed.id);
        expect(await storage.getComments(doomed.id)).toEqual([]);
        await expect(storage.deleteComment(doomedComment.id)).rejects.toBeInstanceOf(NotFoundError);

        await storage.deleteProject(project.id);
        expect(await storage.getComments(sibling.id)).toEqual([]);
        expect(await storage.getComments(survivor.id)).toEqual([kept]);
      });

      it("returns copies that cannot mutate stored state", async () => {
        const task = await createTask();
        const comment = await storage.addComment({ taskId: task.id, body: "original" });
        const snapshot = { ...comment };
        comment.body = "mutated";
        const listed = await storage.getComments(task.id);
        if (listed[0]) listed[0].body = "mutated";
        expect(await storage.getComments(task.id)).toEqual([snapshot]);
      });
    });

    describe("attachments", () => {
      async function createTask(title = "t"): Promise<Task> {
        const project = await createProject();
        return storage.saveTask({ projectId: project.id, title });
      }

      async function assertUnsupportedIfConfigured(taskId: string): Promise<boolean> {
        if (harness.supportsAttachments !== false) return false;
        for (const call of [
          () => storage.getAttachments(taskId),
          () => storage.getAttachment(UNKNOWN_ID),
          () => storage.addAttachment({ taskId, name: "note.md", data: "# hi" }),
          () => storage.deleteAttachment(UNKNOWN_ID),
        ]) {
          const err: unknown = await call().catch((e: unknown) => e);
          expect(err).toBeInstanceOf(StorageError);
          expect((err as StorageError).reason).toBe("unsupported");
        }
        return true;
      }

      it("starts with no attachments, also for an unknown task", async () => {
        const task = await createTask();
        if (await assertUnsupportedIfConfigured(task.id)) return;
        expect(await storage.getAttachments(task.id)).toEqual([]);
        expect(await storage.getAttachments(UNKNOWN_ID)).toEqual([]);
        expect(await storage.getAttachment(UNKNOWN_ID)).toBeNull();
      });

      it("adds text and binary attachments, infers MIME types, lists oldest first, and touches the task", async () => {
        const task = await createTask();
        if (await assertUnsupportedIfConfigured(task.id)) return;
        const mdText = "# Architecture\n\n- Step 1\n- Step 2\n";
        const first = await storage.addAttachment({
          taskId: task.id,
          name: "  spec.md  ",
          data: mdText,
        });
        const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        const second = await storage.addAttachment(
          {
            taskId: task.id,
            name: "screen.png",
            mimeType: "image/png",
            data: pngBytes,
          },
          { actor: "claude" },
        );

        expect(first).toMatchObject({
          taskId: task.id,
          name: "spec.md",
          mimeType: "text/markdown",
          size: encodeUtf8(mdText).byteLength,
        });
        expect(first).not.toHaveProperty("createdBy");
        expect(second).toMatchObject({
          taskId: task.id,
          name: "screen.png",
          mimeType: "image/png",
          size: pngBytes.byteLength,
          createdBy: "claude",
        });
        expect(AttachmentSchema.parse(first)).toEqual(first);
        expect(AttachmentSchema.parse(second)).toEqual(second);
        expect(await storage.getAttachments(task.id)).toEqual([first, second]);

        const firstContent = await storage.getAttachment(first.id);
        if (firstContent === null) throw new Error("expected first attachment content");
        expect(decodeUtf8(firstContent.data)).toBe(mdText);

        const secondContent = await storage.getAttachment(second.id);
        expect(secondContent).toEqual({ ...second, data: pngBytes });

        const touched = await storage.getTask(task.id);
        if (touched === null) throw new Error("task with attachments was not found");
        expect(touched).toMatchObject({
          ...task,
          updatedAt: touched.updatedAt,
          attachmentCount: 2,
          updatedBy: "claude",
        });
        expect(touched.updatedAt > task.updatedAt).toBe(true);
        expect(await storage.getTasks({ projectId: task.projectId })).toEqual([touched]);
      });

      it("rejects invalid attachment names, MIME types, empty payloads, and missing tasks", async () => {
        const task = await createTask();
        if (await assertUnsupportedIfConfigured(task.id)) return;
        await expect(
          storage.addAttachment({ taskId: task.id, name: "../evil.md", data: "x" }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
          storage.addAttachment({ taskId: task.id, name: "sub/path.md", data: "x" }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
          storage.addAttachment({ taskId: task.id, name: "empty.txt", data: "" }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(
          storage.addAttachment({
            taskId: task.id,
            name: "xss.html",
            mimeType: "text/html",
            data: "<script>alert(1)</script>",
          }),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.getAttachments(MALFORMED_ID)).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.getAttachment(MALFORMED_ID)).rejects.toBeInstanceOf(ValidationError);
        await expect(
          storage.addAttachment({ taskId: UNKNOWN_ID, name: "note.md", data: "hello" }),
        ).rejects.toBeInstanceOf(NotFoundError);
        expect(await storage.getAttachments(task.id)).toEqual([]);
      });

      it("deletes one attachment and updates attachmentCount without touching updatedAt", async () => {
        const task = await createTask();
        if (await assertUnsupportedIfConfigured(task.id)) return;
        const gone = await storage.addAttachment({ taskId: task.id, name: "gone.txt", data: "gone" });
        const kept = await storage.addAttachment({ taskId: task.id, name: "kept.txt", data: "kept" });
        const touched = await storage.getTask(task.id);
        if (touched === null) throw new Error("task with attachments was not found");
        const { attachmentCount: initialCount, ...withoutAttachments } = touched;
        expect(initialCount).toBe(2);

        await storage.deleteAttachment(gone.id);
        expect(await storage.getAttachment(gone.id)).toBeNull();
        expect(await storage.getAttachments(task.id)).toEqual([kept]);
        expect(await storage.getTask(task.id)).toEqual({ ...withoutAttachments, attachmentCount: 1 });

        await storage.deleteAttachment(kept.id);
        expect(await storage.getTask(task.id)).toEqual(withoutAttachments);
        await expect(storage.deleteAttachment(gone.id)).rejects.toBeInstanceOf(NotFoundError);
        await expect(storage.deleteAttachment(UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
        await expect(storage.deleteAttachment(MALFORMED_ID)).rejects.toBeInstanceOf(ValidationError);
      });

      it("keeps attachments when a task moves project and deletes them with the task or project", async () => {
        const task = await createTask();
        if (await assertUnsupportedIfConfigured(task.id)) return;
        const moving = await storage.addAttachment({
          taskId: task.id,
          name: "travels.md",
          data: "travels along",
        });
        const target = await createProject("target");
        await storage.updateTask(task.id, { projectId: target.id });
        expect(await storage.getAttachments(task.id)).toEqual([moving]);
        const movedContent = await storage.getAttachment(moving.id);
        if (movedContent === null) throw new Error("expected moved attachment content");
        expect(decodeUtf8(movedContent.data)).toBe("travels along");

        const doomedProject = await createProject("doomed");
        const doomedTask = await storage.saveTask({ projectId: doomedProject.id, title: "doomed" });
        const siblingTask = await storage.saveTask({ projectId: doomedProject.id, title: "sibling" });
        const doomedAttachment = await storage.addAttachment({
          taskId: doomedTask.id,
          name: "doomed.txt",
          data: "gone with task",
        });
        const siblingAttachment = await storage.addAttachment({
          taskId: siblingTask.id,
          name: "sibling.txt",
          data: "gone with project",
        });

        await storage.deleteTask(doomedTask.id);
        expect(await storage.getAttachments(doomedTask.id)).toEqual([]);
        expect(await storage.getAttachment(doomedAttachment.id)).toBeNull();

        await storage.deleteProject(doomedProject.id);
        expect(await storage.getAttachments(siblingTask.id)).toEqual([]);
        expect(await storage.getAttachment(siblingAttachment.id)).toBeNull();
        expect(await storage.getAttachments(task.id)).toEqual([moving]);
      });
    });

    describe("checkpoints", () => {
      async function createTask(title = "t"): Promise<Task> {
        const project = await createProject();
        return storage.saveTask({ projectId: project.id, title });
      }

      const snapshot = (summary: string) => ({
        summary,
        modifiedArtifacts: ["src/a.ts"],
        decisionsMade: ["keep it simple"],
        nextStepInstructions: "Run the tests",
      });
      const input = (taskId: string, stepIndex: number, summary = `step ${String(stepIndex)}`) => ({
        taskId,
        stepIndex,
        status: "IN_PROGRESS" as const,
        stateSnapshot: snapshot(summary),
      });

      it("yields an empty list for a task without checkpoints or an unknown task", async () => {
        const task = await createTask();
        expect(await storage.getCheckpoints(task.id)).toEqual([]);
        expect(await storage.getCheckpoints(UNKNOWN_ID)).toEqual([]);
        await expect(storage.getCheckpoints(MALFORMED_ID)).rejects.toBeInstanceOf(ValidationError);
      });

      it("saves checkpoints and lists them ordered by step", async () => {
        const task = await createTask();
        const second = await storage.saveCheckpoint(input(task.id, 2));
        const first = await storage.saveCheckpoint(input(task.id, 0));
        expect(first.id).not.toBe(second.id);
        expect(await storage.getCheckpoints(task.id)).toEqual([first, second]);
      });

      it("upserts a step keeping its identity and creation time", async () => {
        const task = await createTask();
        const original = await storage.saveCheckpoint(input(task.id, 1, "first try"));
        const updated = await storage.saveCheckpoint({ ...input(task.id, 1, "second try"), status: "COMPLETED" });
        expect(updated.id).toBe(original.id);
        expect(updated.createdAt).toBe(original.createdAt);
        expect(updated.status).toBe("COMPLETED");
        expect(await storage.getCheckpoints(task.id)).toEqual([updated]);
      });

      it("records the saving actor and keeps the original author on overwrite", async () => {
        const task = await createTask();
        const saved = await storage.saveCheckpoint(input(task.id, 0), { actor: "claude" });
        expect(saved.createdBy).toBe("claude");
        const overwritten = await storage.saveCheckpoint({ ...input(task.id, 0), status: "FAILED" }, { actor: "codex" });
        expect(overwritten.createdBy).toBe("claude");
        expect(await storage.getCheckpoints(task.id)).toEqual([overwritten]);
        expect((await storage.saveCheckpoint(input(task.id, 1))).createdBy).toBeUndefined();
        const backfilled = await storage.saveCheckpoint({ ...input(task.id, 1), status: "COMPLETED" }, { actor: "codex" });
        expect(backfilled.createdBy).toBe("codex");
        expect(await storage.getCheckpoints(task.id)).toEqual([overwritten, backfilled]);
      });

      it("rejects invalid input and unknown tasks", async () => {
        const task = await createTask();
        await expect(storage.saveCheckpoint({ ...input(task.id, -1) })).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.saveCheckpoint({ ...input(task.id, 0), status: "done" } as never)).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.saveCheckpoint({ ...input(task.id, 0), extra: true } as never)).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.saveCheckpoint(input(UNKNOWN_ID, 0))).rejects.toBeInstanceOf(NotFoundError);
        expect(await storage.getCheckpoints(task.id)).toEqual([]);
      });

      it("does not change the task or its workflow gates", async () => {
        const task = await createTask();
        await storage.saveCheckpoint(input(task.id, 0));
        expect(await storage.getTask(task.id)).toEqual(task);
      });

      it("travels with a task that moves and is removed with its task or project", async () => {
        const target = await createProject("target");
        const doomedProject = await createProject("doomed");
        const moving = await createTask("moving");
        const doomed = await storage.saveTask({ projectId: doomedProject.id, title: "doomed" });
        const survivor = await createTask("survivor");
        const movingCheckpoint = await storage.saveCheckpoint(input(moving.id, 0));
        await storage.saveCheckpoint(input(doomed.id, 0));
        const kept = await storage.saveCheckpoint(input(survivor.id, 0));

        await storage.updateTask(moving.id, { projectId: target.id });
        expect(await storage.getCheckpoints(moving.id)).toEqual([movingCheckpoint]);

        await storage.deleteTask(moving.id);
        expect(await storage.getCheckpoints(moving.id)).toEqual([]);

        await storage.deleteProject(doomedProject.id);
        expect(await storage.getCheckpoints(doomed.id)).toEqual([]);
        expect(await storage.getCheckpoints(survivor.id)).toEqual([kept]);
      });

      it("round-trips through project bundles, and old bundles import without checkpoints", async () => {
        const project = await createProject("bundled");
        const task = await storage.saveTask({ projectId: project.id, title: "bundled task" });
        const checkpoint = await storage.saveCheckpoint(input(task.id, 3));

        const bundle = await storage.exportProject(project.id);
        expect(bundle.checkpoints).toEqual([checkpoint]);

        await storage.deleteProject(project.id);
        await storage.importProject(bundle);
        expect(await storage.getCheckpoints(task.id)).toEqual([checkpoint]);

        await storage.importProject(bundle);
        expect(await storage.getCheckpoints(task.id)).toEqual([checkpoint]);

        const legacy = { ...bundle };
        delete legacy.checkpoints;
        await storage.deleteProject(project.id);
        await storage.importProject(legacy);
        expect(await storage.getCheckpoints(task.id)).toEqual([]);
      });
    });

    describe("webhooks", () => {
      it("starts empty", async () => {
        expect(await storage.getWebhooks()).toEqual([]);
        expect(await storage.getWebhook(UNKNOWN_ID)).toBeNull();
      });

      it("creates a webhook, resolves it by ID and token, updates and records triggers", async () => {
        const project = await createProject("Hooked");
        const created = await storage.createWebhook({
          projectId: project.id,
          name: "  Sentry Prod  ",
          provider: "sentry",
          defaultPriority: "high",
          defaultLabels: ["sentry", "prod"],
          mapping: { title: "data.issue.title" },
          skipPendingFeedback: true,
        });
        expect(created).toMatchObject({
          projectId: project.id,
          name: "Sentry Prod",
          provider: "sentry",
          enabled: true,
          triggerCount: 0,
          defaultPriority: "high",
          defaultLabels: ["sentry", "prod"],
          mapping: { title: "data.issue.title" },
          skipPendingFeedback: true,
        });
        expect(WebhookSchema.parse(created)).toEqual(created);
        expect(await storage.getWebhook(created.id)).toEqual(created);
        expect(await storage.getWebhookByToken(created.token)).toEqual(created);
        expect(await storage.getWebhooks({ projectId: project.id })).toEqual([created]);

        const updated = await storage.updateWebhook(created.id, {
          name: "Jira Sync",
          provider: "jira",
          enabled: false,
          mapping: null,
          defaultPriority: null,
          skipPendingFeedback: false,
          regenerateToken: true,
        });
        expect(updated.name).toBe("Jira Sync");
        expect(updated.provider).toBe("jira");
        expect(updated.enabled).toBe(false);
        expect(updated.token).not.toBe(created.token);
        expect(updated).not.toHaveProperty("mapping");
        expect(updated).not.toHaveProperty("defaultPriority");
        expect(updated).not.toHaveProperty("skipPendingFeedback");
        expect(await storage.getWebhookByToken(created.token)).toBeNull();
        expect(await storage.getWebhookByToken(updated.token)).toEqual(updated);

        const triggered = await storage.recordWebhookTrigger(updated.id);
        expect(triggered.triggerCount).toBe(1);
        expect(triggered.lastTriggeredAt).toBeDefined();
        expect(await storage.getWebhook(updated.id)).toEqual(triggered);

        await storage.deleteWebhook(updated.id);
        expect(await storage.getWebhook(updated.id)).toBeNull();
        expect(await storage.getWebhooks()).toEqual([]);
      });

      it("deletes project webhooks when the project is deleted", async () => {
        const doomed = await createProject("doomed");
        const survivor = await createProject("survivor");
        const doomedHook = await storage.createWebhook({ projectId: doomed.id, name: "Doomed Hook" });
        const survivorHook = await storage.createWebhook({ projectId: survivor.id, name: "Survivor Hook" });

        await storage.deleteProject(doomed.id);
        expect(await storage.getWebhook(doomedHook.id)).toBeNull();
        expect(await storage.getWebhooks()).toEqual([survivorHook]);
      });

      it("rejects webhooks on missing projects and mutations on missing webhooks", async () => {
        await expect(
          storage.createWebhook({ projectId: UNKNOWN_ID, name: "Missing" }),
        ).rejects.toBeInstanceOf(NotFoundError);
        await expect(storage.updateWebhook(UNKNOWN_ID, { name: "Renamed" })).rejects.toBeInstanceOf(
          NotFoundError,
        );
        await expect(storage.deleteWebhook(UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
        await expect(storage.recordWebhookTrigger(UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
      });
    });

    describe("abort", () => {
      it("rejects every method with the signal reason and changes nothing", async () => {
        const project = await createProject();
        const task = await storage.saveTask({ projectId: project.id, title: "t" });
        const comment = await storage.addComment({ taskId: task.id, body: "c" });
        const attachment =
          harness.supportsAttachments === false
            ? null
            : await storage.addAttachment({ taskId: task.id, name: "a.txt", data: "a" });
        const touchedTask = await storage.getTask(task.id);
        if (touchedTask === null) throw new Error("commented task was not found");
        const webhook = await storage.createWebhook({ projectId: project.id, name: "w" });
        const { signal, reason } = abortedSignal();
        const opts = { signal };

        const calls: (() => Promise<unknown>)[] = [
          () => storage.getProjects(opts),
          () => storage.getProject(project.id, opts),
          () => storage.createProject({ name: "new" }, opts),
          () => storage.updateProject(project.id, { name: "changed" }, opts),
          () => storage.deleteProject(project.id, opts),
          () => storage.getTasks(undefined, opts),
          () => storage.getTask(task.id, opts),
          () => storage.saveTask({ projectId: project.id, title: "new" }, opts),
          () => storage.updateTask(task.id, { title: "changed" }, opts),
          () => storage.deleteTask(task.id, opts),
          () => storage.completeTask(task.id, opts),
          () => storage.getComments(task.id, opts),
          () => storage.addComment({ taskId: task.id, body: "new" }, opts),
          () => storage.deleteComment(comment.id, opts),
          ...(attachment === null
            ? []
            : [
                () => storage.getAttachments(task.id, opts),
                () => storage.getAttachment(attachment.id, opts),
                () => storage.addAttachment({ taskId: task.id, name: "b.txt", data: "b" }, opts),
                () => storage.deleteAttachment(attachment.id, opts),
              ]),
          () => storage.getWebhooks(undefined, opts),
          () => storage.getWebhook(webhook.id, opts),
          () => storage.getWebhookByToken(webhook.token, opts),
          () => storage.createWebhook({ projectId: project.id, name: "new" }, opts),
          () => storage.updateWebhook(webhook.id, { name: "changed" }, opts),
          () => storage.deleteWebhook(webhook.id, opts),
          () => storage.recordWebhookTrigger(webhook.id, opts),
          () => storage.exportProject(project.id, opts),
          () => storage.exportAll(opts),
        ];
        for (const call of calls) {
          await expect(call()).rejects.toBe(reason);
        }

        expect(await storage.getProjects()).toEqual([project]);
        expect(await storage.getTasks()).toEqual([touchedTask]);
        expect(await storage.getComments(task.id)).toEqual([comment]);
        expect(await storage.getWebhooks()).toEqual([webhook]);
      });
    });

    describe("ticket codes", () => {
      it("derives a project key from the name and keeps it unique", async () => {
        const first = await storage.createProject({ name: "Bitig" });
        const second = await storage.createProject({ name: "bitig app" });
        expect(first.key).toBe("BIT");
        expect(second.key).toBe("BIT2");
        expect(await storage.getProject(second.id)).toEqual(second);
      });

      it("takes a given key uppercased and rejects one in use", async () => {
        const project = await storage.createProject({ name: "Project", key: " web " });
        expect(project.key).toBe("WEB");
        await expect(storage.createProject({ name: "Other", key: "Web" })).rejects.toBeInstanceOf(
          ValidationError,
        );
        await expect(storage.createProject({ name: "Other", key: "1AB" })).rejects.toBeInstanceOf(
          ValidationError,
        );
        expect(await storage.getProjects()).toEqual([project]);
      });

      it("changes a key unless another project uses it", async () => {
        const a = await storage.createProject({ name: "Alpha" });
        const b = await storage.createProject({ name: "Beta" });
        const renamed = await storage.updateProject(a.id, { key: "alf" });
        expect(renamed.key).toBe("ALF");
        expect(await storage.getProject(a.id)).toEqual(renamed);
        expect((await storage.updateProject(a.id, { key: "ALF", name: "Alpha 2" })).key).toBe("ALF");
        await expect(storage.updateProject(b.id, { key: "ALF" })).rejects.toBeInstanceOf(ValidationError);
        expect(await storage.getProject(b.id)).toEqual(b);
      });

      it("numbers tasks per project and keeps numbers on update and completion", async () => {
        const a = await createProject("a");
        const b = await createProject("b");
        const a1 = await storage.saveTask({ projectId: a.id, title: "a1" });
        const a2 = await storage.saveTask({ projectId: a.id, title: "a2" });
        const b1 = await storage.saveTask({ projectId: b.id, title: "b1" });
        expect([a1.number, a2.number, b1.number]).toEqual([1, 2, 1]);
        expect(await storage.getTask(a2.id)).toEqual(a2);

        expect((await storage.updateTask(a1.id, { title: "renamed" })).number).toBe(1);
        expect((await storage.completeTask(a1.id)).number).toBe(1);
        await storage.deleteTask(a1.id);
        expect((await storage.saveTask({ projectId: a.id, title: "a3" })).number).toBe(3);
      });

      it("gives a moved task the next number in its new project", async () => {
        const a = await createProject("a");
        const b = await createProject("b");
        await storage.saveTask({ projectId: b.id, title: "b1" });
        const task = await storage.saveTask({ projectId: a.id, title: "a1" });
        const moved = await storage.updateTask(task.id, { projectId: b.id });
        expect(moved.number).toBe(2);
        expect(await storage.getTask(task.id)).toEqual(moved);
      });

      it("does not let callers set a task number", async () => {
        const project = await createProject();
        const task = await storage.saveTask({ projectId: project.id, title: "t" });
        await expect(
          storage.saveTask({ projectId: project.id, title: "t", number: 9 } as never),
        ).rejects.toBeInstanceOf(ValidationError);
        await expect(storage.updateTask(task.id, { number: 9 } as never)).rejects.toBeInstanceOf(
          ValidationError,
        );
        expect(await storage.getTasks()).toEqual([task]);
      });

      it("imports projects and tasks without codes as they are", async () => {
        const bundle = {
          version: 1 as const,
          exportedAt: "2026-01-01T00:00:00.000Z",
          project: {
            id: "01940000-0000-7000-8000-0000000000a1",
            name: "Legacy",
            description: "",
            kind: "hobby" as const,
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
          tasks: [
            {
              id: "01940000-0000-7000-8000-0000000000a2",
              projectId: "01940000-0000-7000-8000-0000000000a1",
              title: "Old",
              description: "",
              status: "todo" as const,
              isPublic: false,
              createdAt: "2026-01-01T00:00:00.000Z",
              updatedAt: "2026-01-01T00:00:00.000Z",
            },
          ],
        };
        await storage.importProject(bundle);
        expect(await storage.getProject(bundle.project.id)).toEqual(bundle.project);
        expect(await storage.getTasks()).toEqual(bundle.tasks);
        const next = await storage.saveTask({ projectId: bundle.project.id, title: "New" });
        expect(next.number).toBe(1);
      });
    });

    describe("interoperability and bundles", () => {
      it("exports and imports a project bundle with exact fields and tasks", async () => {
        const project = await storage.createProject({
          name: "Export Test",
          kind: "open_source",
          resources: [{ type: "repository", label: "Code", url: "https://github.com/acme/export" }],
        });
        const t1 = await storage.saveTask({
          projectId: project.id,
          title: "Task 1",
          description: "Desc 1",
          status: "in_progress",
          priority: "urgent",
          dueDate: "2026-12-31",
          labels: ["bug", "core"],
          order: 10,
          checklist: [{ text: "Sub", done: true }],
          needsHuman: "Review the export",
        });
        const t2 = await storage.saveTask({
          projectId: project.id,
          title: "Task 2",
          isPublic: true,
          dependsOn: [t1.id],
        });
        const c1 = await storage.addComment({ taskId: t2.id, body: "On the public task" });
        const c2 = await storage.addComment({ taskId: t1.id, body: "Context", authorType: "agent", author: "claude" });
        const touchedT1 = await storage.getTask(t1.id);
        const touchedT2 = await storage.getTask(t2.id);
        if (touchedT1 === null || touchedT2 === null) throw new Error("commented task was not found");

        const bundle = await storage.exportProject(project.id);
        expect(bundle.version).toBe(1);
        expect(bundle.project).toEqual(project);
        expect(bundle.tasks).toEqual([touchedT1, touchedT2]);
        expect(bundle.comments).toEqual([c1, c2]);

        // Delete project to test import restores it
        await storage.deleteProject(project.id);
        expect(await storage.getProject(project.id)).toBeNull();
        expect(await storage.getTasks({ projectId: project.id })).toEqual([]);

        // Import the bundle
        const importedProject = await storage.importProject(bundle);
        expect(importedProject).toEqual(project);
        expect(await storage.getProject(project.id)).toEqual(project);
        expect(await storage.getTasks({ projectId: project.id })).toEqual([touchedT1, touchedT2]);
        expect(await storage.getComments(t1.id)).toEqual([c2]);
        expect(await storage.getComments(t2.id)).toEqual([c1]);

        // Importing again changes nothing
        await storage.importProject(bundle);
        expect(await storage.getComments(t1.id)).toEqual([c2]);
      });

      it("exportProject throws NotFoundError on missing project", async () => {
        await expect(storage.exportProject(UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
      });

      it("exports and imports a full backup bundle", async () => {
        const p1 = await storage.createProject({ name: "P1" });
        const p2 = await storage.createProject({ name: "P2" });
        const t1 = await storage.saveTask({ projectId: p1.id, title: "T1" });
        const t2 = await storage.saveTask({ projectId: p2.id, title: "T2" });
        const comment = await storage.addComment({ taskId: t2.id, body: "Backed up" });
        const touchedT2 = await storage.getTask(t2.id);
        if (touchedT2 === null) throw new Error("commented task was not found");

        const backup = await storage.exportAll();
        expect(backup.version).toBe(1);
        expect(backup.bundles.length).toBe(2);

        await storage.deleteProject(p1.id);
        await storage.deleteProject(p2.id);
        expect(await storage.getProjects()).toEqual([]);

        await storage.importBackup(backup);
        expect(await storage.getProjects()).toEqual([p1, p2]);
        expect(await storage.getTasks()).toEqual([t1, touchedT2]);
        expect(await storage.getComments(t2.id)).toEqual([comment]);
      });
    });

    describe("integrity", () => {
      it("returns copies that cannot mutate stored state", async () => {
        const project = await storage.createProject({
          name: "p",
          resources: [{ type: "other", label: "Site", url: "https://example.com" }],
        });
        const task = await storage.saveTask({
          projectId: project.id,
          title: "t",
          labels: ["a"],
          checklist: [{ text: "item", done: false }],
        });
        const snapshotProject = {
          ...project,
          resources: [{ type: "other", label: "Site", url: "https://example.com" }],
        };
        const snapshotTask = { ...task, labels: ["a"], checklist: [{ text: "item", done: false }] };

        project.name = "mutated";
        project.resources?.push({ type: "other", label: "pushed", url: "https://x.example.com" });
        const listedProject = (await storage.getProjects())[0]?.resources?.[0];
        if (listedProject) listedProject.label = "mutated";
        task.title = "mutated";
        task.labels?.push("b");
        task.checklist?.push({ text: "pushed", done: false });
        const listed = await storage.getTasks();
        listed[0]?.labels?.push("c");
        const listedItem = listed[0]?.checklist?.[0];
        if (listedItem) listedItem.done = true;

        expect(await storage.getProject(project.id)).toEqual(snapshotProject);
        expect(await storage.getTask(task.id)).toEqual(snapshotTask);
      });
    });
  });
}

