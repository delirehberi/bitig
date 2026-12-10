import { describe, expect, it } from "vitest";
import type { Task } from "@bitig/core";
import { resolveTaskProposal, type TaskProposalContext } from "./task-proposal";

const PROJECT_ID = "01a14ecf-281e-7436-8c52-a524c5fabc2f";
const CONVERSATION_ID = "01a14ecf-281e-7436-8c52-a524c5fabe09";
const EXISTING: Task = {
  id: "01a14ecf-281e-7436-8c52-a524c5fabe10",
  projectId: PROJECT_ID,
  number: 7,
  title: "Add schema",
  description: "",
  status: "todo",
  isPublic: false,
  createdAt: "2026-12-05T10:00:00.000Z",
  updatedAt: "2026-12-05T10:00:00.000Z",
};
const CONTEXT: TaskProposalContext = {
  project: { id: PROJECT_ID, key: "BIT" },
  tasks: [EXISTING],
  runLevels: [{ key: "cheap" }],
  conversationId: CONVERSATION_ID,
};

describe("resolveTaskProposal (BIT-395)", () => {
  it("accepts nulls, resolves keys and ticket codes, and keeps only the profile fields an agent may set", () => {
    const { tasks, error } = resolveTaskProposal(
      [
        { key: "umbrella", title: "Ship", description: null, parent: null, dependsOn: ["api"] },
        {
          key: "api",
          title: "Build the API",
          parent: "umbrella",
          dependsOn: ["BIT-7", EXISTING.id],
          pendingApproval: false,
          runProfile: { level: "cheap", source: "manual", selection: { providerInstanceId: "x", model: "y" } },
        },
        { key: "ui", title: "Build the UI", runProfile: { level: "unknown" } },
      ],
      CONTEXT,
    );

    expect(error).toBeUndefined();
    const [umbrella, api, ui] = tasks;
    expect(umbrella).toMatchObject({ description: "", dependsOn: [api?.id] });
    expect(api).toEqual({
      id: api?.id,
      title: "Build the API",
      description: "",
      parentId: umbrella?.id,
      dependsOn: [EXISTING.id],
      runProfile: { level: "cheap" },
    });
    expect(ui).not.toHaveProperty("runProfile");
  });

  it("does not propose a task this conversation already drafted, but still lets others depend on it", () => {
    const { tasks } = resolveTaskProposal(
      [
        { key: "schema", title: "add schema " },
        { key: "api", title: "Build the API", dependsOn: ["schema"] },
      ],
      { ...CONTEXT, tasks: [{ ...EXISTING, sourceThreadId: CONVERSATION_ID }] },
    );

    expect(tasks).toEqual([expect.objectContaining({ title: "Build the API", dependsOn: [EXISTING.id] })]);
  });

  it.each([
    ["a task outside the project", [{ key: "a", title: "A", dependsOn: ["WOR-7"] }], 'refers to "WOR-7"'],
    [
      "a repeated key",
      [
        { key: "a", title: "A" },
        { key: "a", title: "B" },
      ],
      "same key",
    ],
    ["a missing title", [{ key: "a", title: "A" }, { key: "b" }], "Task 2 title"],
    [
      "a dependency loop",
      [
        { key: "a", title: "A", dependsOn: ["b"] },
        { key: "b", title: "B", dependsOn: ["a"] },
      ],
      "loop",
    ],
  ])("rejects the whole plan for %s", (_name, raw, message) => {
    const proposal = resolveTaskProposal(raw, CONTEXT);

    expect(proposal.tasks).toEqual([]);
    expect(proposal.error).toContain(message);
  });
});
