import { describe, expect, it } from "vitest";
import type { AbortSignalLike } from "../../storage/abort";
import { createProject, type ContractContext } from "./context";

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

export function registerAbortContract(ctx: ContractContext): void {
  describe("abort", () => {
    it("rejects every method with the signal reason and changes nothing", async () => {
      const project = await createProject(ctx);
      const task = await ctx.storage.saveTask({ projectId: project.id, title: "t" });
      const comment = await ctx.storage.addComment({ taskId: task.id, body: "c" });
      const attachment =
        ctx.harness.supportsAttachments === false
          ? null
          : await ctx.storage.addAttachment({ taskId: task.id, name: "a.txt", data: "a" });
      const touchedTask = await ctx.storage.getTask(task.id);
      if (touchedTask === null) throw new Error("commented task was not found");
      const webhook = await ctx.storage.createWebhook({ projectId: project.id, name: "w" });
      const { signal, reason } = abortedSignal();
      const opts = { signal };

      const calls: (() => Promise<unknown>)[] = [
        () => ctx.storage.getProjects(opts),
        () => ctx.storage.getProject(project.id, opts),
        () => ctx.storage.createProject({ name: "new" }, opts),
        () => ctx.storage.updateProject(project.id, { name: "changed" }, opts),
        () => ctx.storage.deleteProject(project.id, opts),
        () => ctx.storage.getTasks(undefined, opts),
        () => ctx.storage.getTask(task.id, opts),
        () => ctx.storage.saveTask({ projectId: project.id, title: "new" }, opts),
        () => ctx.storage.updateTask(task.id, { title: "changed" }, opts),
        () => ctx.storage.deleteTask(task.id, opts),
        () => ctx.storage.completeTask(task.id, opts),
        () => ctx.storage.getComments(task.id, opts),
        () => ctx.storage.addComment({ taskId: task.id, body: "new" }, opts),
        () => ctx.storage.deleteComment(comment.id, opts),
        ...(attachment === null
          ? []
          : [
              () => ctx.storage.getAttachments(task.id, opts),
              () => ctx.storage.getAttachment(attachment.id, opts),
              () => ctx.storage.addAttachment({ taskId: task.id, name: "b.txt", data: "b" }, opts),
              () => ctx.storage.deleteAttachment(attachment.id, opts),
            ]),
        () => ctx.storage.getWebhooks(undefined, opts),
        () => ctx.storage.getWebhook(webhook.id, opts),
        () => ctx.storage.getWebhookByToken(webhook.token, opts),
        () => ctx.storage.createWebhook({ projectId: project.id, name: "new" }, opts),
        () => ctx.storage.updateWebhook(webhook.id, { name: "changed" }, opts),
        () => ctx.storage.deleteWebhook(webhook.id, opts),
        () => ctx.storage.recordWebhookTrigger(webhook.id, opts),
        () => ctx.storage.exportProject(project.id, opts),
        () => ctx.storage.exportAll(opts),
      ];
      for (const call of calls) {
        await expect(call()).rejects.toBe(reason);
      }

      expect(await ctx.storage.getProjects()).toEqual([project]);
      expect(await ctx.storage.getTasks()).toEqual([touchedTask]);
      expect(await ctx.storage.getComments(task.id)).toEqual([comment]);
      expect(await ctx.storage.getWebhooks()).toEqual([webhook]);
    });
  });
}
