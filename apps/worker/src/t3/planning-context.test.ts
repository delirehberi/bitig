import { InMemoryStorage, PROJECT_T3_CONTEXT_MAX_CHARS } from "@bitig/core";
import { describe, expect, it, vi } from "vitest";
import {
  PLANNING_KNOWLEDGE_TOP_K,
  loadProjectPlanningContext,
  type ProjectKnowledgeProvider,
} from "./planning-context";

describe("loadProjectPlanningContext (BIT-271)", () => {
  it("builds bounded context from storage tasks, comments, checkpoint decisions, and the knowledgeProvider hook", async () => {
    const storage = new InMemoryStorage();
    const project = await storage.createProject({
      name: "Bitig",
      key: "BIT",
      description: "Subscriptions-first AI planning & task management",
      resources: [
        { type: "repository", label: "Repo", url: "https://github.com/workouse/bitig" },
        { type: "design", label: "Designs", url: "https://figma.com/file/bitig" },
      ],
    });

    const foundation = await storage.saveTask({
      projectId: project.id,
      title: "Add planning mode",
      status: "done",
    });
    await storage.saveCheckpoint({
      taskId: foundation.id,
      stepIndex: 1,
      status: "COMPLETED",
      stateSnapshot: {
        summary: "Shipped planning mode",
        modifiedArtifacts: ["apps/worker/src/t3/service.ts"],
        decisionsMade: ["Pass interactionMode: plan and force root workspace."],
        nextStepInstructions: "Done",
      },
    });

    const active = await storage.saveTask({
      projectId: project.id,
      title: "Inject project context",
      status: "in_progress",
    });
    await storage.addComment({
      taskId: active.id,
      author: "Emre",
      authorType: "human",
      body: "Show a collapsed Context row at the top of the thread.",
    });

    await storage.saveTask({
      projectId: project.id,
      title: "Build Conversations screen",
      status: "todo",
      dependsOn: [active.id],
    });

    await storage.saveTask({
      projectId: project.id,
      title: "Add keyboard shortcuts",
      status: "todo",
    });

    await storage.saveTask({
      projectId: project.id,
      title: "Draft: Global conversations",
      status: "todo",
      pendingApproval: true,
    });

    const getTopEntries = vi.fn<ProjectKnowledgeProvider["getTopEntries"]>().mockResolvedValue({
      entries: [
        { title: "Architecture", content: "Threads are for thinking; tasks are for doing." },
      ],
      totalCount: 4,
    });

    const context = await loadProjectPlanningContext(
      { storage, knowledgeProvider: { getTopEntries } },
      { project, prompt: "What is open in this project and what is blocked?" },
    );

    expect(getTopEntries).toHaveBeenCalledWith({
      projectId: project.id,
      query: "What is open in this project and what is blocked?",
      limit: PLANNING_KNOWLEDGE_TOP_K,
    });
    expect(context.length).toBeLessThanOrEqual(PROJECT_T3_CONTEXT_MAX_CHARS);
    expect(context).toContain('## Project context: "Bitig" (key: BIT)');
    expect(context).toContain("- [repository] Repo: https://github.com/workouse/bitig");
    expect(context).toContain("- [design] Designs: https://figma.com/file/bitig");
    expect(context).toContain("### Knowledge base");
    expect(context).toContain("Architecture: Threads are for thinking; tasks are for doing.");
    expect(context).toContain("- … 3 more");
    expect(context).toContain("BIT-2: Inject project context");
    expect(context).toContain("BIT-3: Build Conversations screen (blocked by BIT-2)");
    expect(context).toContain("BIT-4: Add keyboard shortcuts");
    expect(context).toContain("BIT-5: Draft: Global conversations");
    expect(context).toContain("BIT-1 (decision): Pass interactionMode: plan and force root workspace.");
    expect(context).toContain("BIT-2 (comment by Emre): Show a collapsed Context row at the top of the thread.");
    expect(context).toContain("list_tasks");
    expect(context).toContain("get_task");
  });

  it("degrades cleanly when the knowledgeProvider hook throws or returns empty", async () => {
    const storage = new InMemoryStorage();
    const project = await storage.createProject({ name: "Solo", key: "SOL" });
    const failingProvider: ProjectKnowledgeProvider = {
      getTopEntries: () => Promise.reject(new Error("Vectorize binding offline")),
    };

    const context = await loadProjectPlanningContext(
      { storage, knowledgeProvider: failingProvider },
      { project, prompt: "Hello" },
    );
    expect(context).toContain('## Project context: "Solo" (key: SOL)');
    expect(context).not.toContain("### Knowledge base");
    expect(context).toContain("### Open tasks (0 total");
  });
});
