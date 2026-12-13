import { describe, expect, it, vi } from "vitest";
import type { CreateCommentInput, CreateTaskInput, ProjectProposal, RoleRoutingSettings, Task } from "@bitig/core";
import type { T3ServiceDeps } from "./deps";
import { createProjectFromConversation } from "./project-draft";

const PROJECT_MANAGER_TEMPLATE_ID = "01a30000-0000-7000-8000-000000000002";
const PROJECT_ID = "project-new";
const THREAD_ID = "thread-1";

const { listOrgRolesMock } = vi.hoisted(() => ({ listOrgRolesMock: vi.fn() }));
vi.mock("../../org-roles", () => ({ listOrgRoles: listOrgRolesMock }));

const PROPOSAL: ProjectProposal = {
  name: "Release",
  kind: "personal",
  description: "Ship the release.",
  tasks: [
    { title: "Write the notes", description: "Summarise it." },
    { title: "Tag the build", description: "Cut the tag." },
  ],
};

function buildDeps(settings: RoleRoutingSettings | undefined) {
  const saveTask = vi.fn((input: CreateTaskInput) =>
    Promise.resolve({ id: `task-${input.title}`, ...input } as unknown as Task),
  );
  const addComment = vi.fn<(input: CreateCommentInput) => Promise<unknown>>(() => Promise.resolve(undefined));
  const deps = {
    store: {
      orgId: "org-1",
      orgRoles: { getRoleRouting: vi.fn(() => Promise.resolve(settings)) },
      getAiRouterSettingsRecord: vi.fn(() => Promise.resolve(undefined)),
      getProjectThread: vi.fn(() => Promise.resolve({ id: THREAD_ID })),
      assignThreadProject: vi.fn(() => Promise.resolve({ id: THREAD_ID, projectId: PROJECT_ID })),
    },
    storage: {
      createProject: vi.fn(() => Promise.resolve({ id: PROJECT_ID })),
      saveTask,
      addComment,
      deleteProject: vi.fn(() => Promise.resolve(undefined)),
    },
    encryptionKey: "",
    now: () => 0,
  } as unknown as T3ServiceDeps;
  return { deps, saveTask, addComment };
}

describe("createProjectFromConversation role routing (BIT-424)", () => {
  it("gives each first task the role routing picks and logs why", async () => {
    listOrgRolesMock.mockResolvedValue([
      {
        templateId: PROJECT_MANAGER_TEMPLATE_ID,
        slug: "project-manager",
        content: { name: "Project Manager", description: "Plans work.", capabilities: ["planning"] },
      },
    ]);
    const { deps, saveTask, addComment } = buildDeps({ rules: [], confidenceThreshold: 0.6 });

    await createProjectFromConversation(deps, THREAD_ID, { proposal: PROPOSAL });

    expect(saveTask).toHaveBeenCalledTimes(2);
    expect(saveTask).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Tag the build", roleId: PROJECT_MANAGER_TEMPLATE_ID }),
    );
    expect(addComment).toHaveBeenCalledTimes(2);
    expect(addComment).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: "task-Tag the build", author: "role-router" }),
    );
  });

  it("creates the first tasks without a role or comment when routing was never turned on", async () => {
    const { deps, saveTask, addComment } = buildDeps(undefined);

    await createProjectFromConversation(deps, THREAD_ID, { proposal: PROPOSAL });

    expect(saveTask).toHaveBeenCalledTimes(2);
    expect(saveTask.mock.calls.every(([input]) => input.roleId === undefined)).toBe(true);
    expect(addComment).not.toHaveBeenCalled();
  });
});
