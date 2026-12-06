import { describe, expect, it } from "vitest";
import { NotFoundError } from "../../domain/errors";
import { WebhookSchema } from "../../domain/schemas";
import { createProject, UNKNOWN_ID, type ContractContext } from "./context";

export function registerWebhooksContract(ctx: ContractContext): void {
  describe("webhooks", () => {
    it("starts empty", async () => {
      expect(await ctx.storage.getWebhooks()).toEqual([]);
      expect(await ctx.storage.getWebhook(UNKNOWN_ID)).toBeNull();
    });

    it("creates a webhook, resolves it by ID and token, updates and records triggers", async () => {
      const project = await createProject(ctx, "Hooked");
      const created = await ctx.storage.createWebhook({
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
      expect(await ctx.storage.getWebhook(created.id)).toEqual(created);
      expect(await ctx.storage.getWebhookByToken(created.token)).toEqual(created);
      expect(await ctx.storage.getWebhooks({ projectId: project.id })).toEqual([created]);

      const updated = await ctx.storage.updateWebhook(created.id, {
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
      expect(await ctx.storage.getWebhookByToken(created.token)).toBeNull();
      expect(await ctx.storage.getWebhookByToken(updated.token)).toEqual(updated);

      const triggered = await ctx.storage.recordWebhookTrigger(updated.id);
      expect(triggered.triggerCount).toBe(1);
      expect(triggered.lastTriggeredAt).toBeDefined();
      expect(await ctx.storage.getWebhook(updated.id)).toEqual(triggered);

      await ctx.storage.deleteWebhook(updated.id);
      expect(await ctx.storage.getWebhook(updated.id)).toBeNull();
      expect(await ctx.storage.getWebhooks()).toEqual([]);
    });

    it("deletes project webhooks when the project is deleted", async () => {
      const doomed = await createProject(ctx, "doomed");
      const survivor = await createProject(ctx, "survivor");
      const doomedHook = await ctx.storage.createWebhook({ projectId: doomed.id, name: "Doomed Hook" });
      const survivorHook = await ctx.storage.createWebhook({ projectId: survivor.id, name: "Survivor Hook" });

      await ctx.storage.deleteProject(doomed.id);
      expect(await ctx.storage.getWebhook(doomedHook.id)).toBeNull();
      expect(await ctx.storage.getWebhooks()).toEqual([survivorHook]);
    });

    it("rejects webhooks on missing projects and mutations on missing webhooks", async () => {
      await expect(
        ctx.storage.createWebhook({ projectId: UNKNOWN_ID, name: "Missing" }),
      ).rejects.toBeInstanceOf(NotFoundError);
      await expect(ctx.storage.updateWebhook(UNKNOWN_ID, { name: "Renamed" })).rejects.toBeInstanceOf(
        NotFoundError,
      );
      await expect(ctx.storage.deleteWebhook(UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
      await expect(ctx.storage.recordWebhookTrigger(UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
    });
  });
}
