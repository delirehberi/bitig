import { describe, expect, it, vi } from "vitest";
import type { CreateCommentInput, CreateTaskInput, RoleRoutingSettings, Task } from "@bitig/core";
import type { T3ServiceDeps } from "../t3/service";
import { chooseTaskRoles, createTaskWithRole } from "./service";

const JUNIOR_TEMPLATE_ID = "01a30000-0000-7000-8000-000000000001";
const PM_TEMPLATE_ID = "01a30000-0000-7000-8000-000000000002";

const { listOrgRolesMock } = vi.hoisted(() => ({ listOrgRolesMock: vi.fn() }));
vi.mock("../org-roles", () => ({ listOrgRoles: listOrgRolesMock }));

const ROLE_VIEWS = [
  {
    templateId: PM_TEMPLATE_ID,
    slug: "project-manager",
    content: { name: "Project Manager", description: "Plans work.", capabilities: ["planning"] },
  },
  {
    templateId: JUNIOR_TEMPLATE_ID,
    slug: "junior-web-developer",
    content: { name: "Junior Web Developer", description: "Edits code.", capabilities: ["code-edit"] },
  },
];

const INPUT: CreateTaskInput = {
  projectId: "proj-1",
  title: "Fix the button",
  labels: ["frontend"],
  status: "todo",
  pendingApproval: true,
};

function buildDeps(options: { readonly settings?: RoleRoutingSettings | undefined; readonly settingsError?: Error }) {
  const saveTask = vi.fn((input: CreateTaskInput) => Promise.resolve({ id: "task-1", ...input } as unknown as Task));
  const addComment = vi.fn<(input: CreateCommentInput) => Promise<unknown>>(() => Promise.resolve(undefined));
  const { settingsError } = options;
  const getRoleRouting = settingsError
    ? vi.fn(() => Promise.reject(settingsError))
    : vi.fn(() => Promise.resolve(options.settings));
  const deps = {
    store: {
      orgId: "org-1",
      orgRoles: { getRoleRouting },
      getAiRouterSettingsRecord: vi.fn(() => Promise.resolve(undefined)),
    },
    storage: { saveTask, addComment },
    encryptionKey: "",
    now: () => 0,
  } as unknown as T3ServiceDeps;
  return { deps, saveTask, addComment };
}

describe("createTaskWithRole", () => {
  it("routes a task by rule and logs the matched rule on the task", async () => {
    listOrgRolesMock.mockResolvedValue(ROLE_VIEWS);
    const { deps, saveTask, addComment } = buildDeps({
      settings: { rules: [{ label: "Frontend", roleSlug: "junior-web-developer" }], confidenceThreshold: 0.6 },
    });

    await createTaskWithRole(deps, INPUT);

    expect(saveTask).toHaveBeenCalledWith(expect.objectContaining({ roleId: JUNIOR_TEMPLATE_ID }), undefined);
    const comment = addComment.mock.calls[0]?.[0];
    expect(comment).toMatchObject({ taskId: "task-1", author: "role-router" });
    expect(comment?.body).toContain("by rule");
  });

  it("keeps an explicit role and does not route or log", async () => {
    listOrgRolesMock.mockClear();
    const { deps, saveTask, addComment } = buildDeps({ settings: undefined });

    await createTaskWithRole(deps, { ...INPUT, roleId: PM_TEMPLATE_ID });

    expect(saveTask).toHaveBeenCalledWith(expect.objectContaining({ roleId: PM_TEMPLATE_ID }), undefined);
    expect(listOrgRolesMock).not.toHaveBeenCalled();
    expect(addComment).not.toHaveBeenCalled();
  });

  it("creates an organisation's task untouched when it never saved routing settings", async () => {
    listOrgRolesMock.mockClear();
    const { deps, saveTask, addComment } = buildDeps({ settings: undefined });

    await createTaskWithRole(deps, INPUT);

    expect(saveTask).toHaveBeenCalledWith(INPUT, undefined);
    expect(listOrgRolesMock).not.toHaveBeenCalled();
    expect(addComment).not.toHaveBeenCalled();
  });

  it("assigns the project manager and says why when an opted-in org has no matching rule and the AI router is off", async () => {
    listOrgRolesMock.mockResolvedValue(ROLE_VIEWS);
    const { deps, saveTask, addComment } = buildDeps({
      settings: { rules: [], confidenceThreshold: 0.6 },
    });

    await createTaskWithRole(deps, INPUT);

    expect(saveTask).toHaveBeenCalledWith(expect.objectContaining({ roleId: PM_TEMPLATE_ID }), undefined);
    expect(addComment.mock.calls[0]?.[0].body).toContain("router disabled or not configured");
  });

  it("creates the task untouched when the routing settings cannot be read", async () => {
    const { deps, saveTask, addComment } = buildDeps({ settingsError: new Error("D1 unavailable") });

    await createTaskWithRole(deps, INPUT);

    expect(saveTask).toHaveBeenCalledWith(INPUT, undefined);
    expect(addComment).not.toHaveBeenCalled();
  });

  it("still creates an opted-in task without a role when routing fails, and logs the failure", async () => {
    listOrgRolesMock.mockRejectedValueOnce(new Error("roles unavailable"));
    const { deps, saveTask, addComment } = buildDeps({
      settings: { rules: [], confidenceThreshold: 0.6 },
    });

    await createTaskWithRole(deps, INPUT);

    expect(saveTask).toHaveBeenCalledWith(INPUT, undefined);
    expect(addComment.mock.calls[0]?.[0].body).toBe("Role routing failed: roles unavailable. The task has no role.");
  });
});

describe("chooseTaskRoles", () => {
  it("returns one routing per task, in the order given", async () => {
    listOrgRolesMock.mockResolvedValue(ROLE_VIEWS);
    const { deps } = buildDeps({
      settings: { rules: [{ label: "Frontend", roleSlug: "junior-web-developer" }], confidenceThreshold: 0.6 },
    });

    const routings = await chooseTaskRoles(deps, [
      { projectId: "proj-1", title: "Write the API", labels: ["backend"] },
      { projectId: "proj-1", title: "Fix the button", labels: ["frontend"] },
    ]);

    expect(routings?.map((routing) => routing.roleId)).toEqual([PM_TEMPLATE_ID, JUNIOR_TEMPLATE_ID]);
  });

  it("returns undefined when the organisation never opted in", async () => {
    listOrgRolesMock.mockClear();
    const { deps } = buildDeps({ settings: undefined });

    expect(await chooseTaskRoles(deps, [INPUT])).toBeUndefined();
    expect(listOrgRolesMock).not.toHaveBeenCalled();
  });
});
