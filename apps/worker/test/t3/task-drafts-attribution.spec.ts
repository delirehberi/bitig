import { env } from "cloudflare:workers";
import { defaultIdGenerator, type Project, type Task } from "@bitig/core";
import { D1UserStore, T3D1Store } from "@bitig/storage-d1";
import { beforeEach, describe, expect, it } from "vitest";
import { registerAndVerify, req, setUp } from "../helpers/multi-user";

const AVATAR_URL = "https://example.com/dev.png";
const DISTILLED_AT = "2026-12-05T10:00:00.000Z";

describe("T3 task drafts: who created them (BIT-395)", () => {
  beforeEach(setUp);

  it("credits the signed-in person, not a name sent by the browser", async () => {
    const { cookie, profile, memberships } = await registerAndVerify({
      email: "dev@bitig.test",
      username: "devuser",
      displayName: "Dev User",
      organisationName: "Dev Org",
    });
    await new D1UserStore(env.DB).update(profile.id, { avatarUrl: AVATAR_URL });
    const project = await (
      await req("/api/projects", { method: "POST", cookie, bodyJson: { name: "Bitig", key: "BIT" } })
    ).json<Project>();
    const store = new T3D1Store(env.DB, memberships[0]?.organisation.id);
    const taskId = defaultIdGenerator();
    const now = Date.parse(DISTILLED_AT);
    await store.saveProjectThread({
      id: defaultIdGenerator(),
      projectId: project.id,
      hostId: "host-1",
      t3ProjectId: "t3-project",
      threadId: "thread-1",
      title: "Plan",
      state: "finished",
      workspaceStrategy: "root",
      startedAt: now,
      updatedAt: now,
    });
    await store.updateProjectThread(project.id, "thread-1", {
      distilledAt: now,
      taskProposal: {
        tasks: [{ id: taskId, title: "Add schema", description: "", runProfile: { reason: "Small" } }],
      },
    });

    const response = await req(`/api/t3/projects/${project.id}/threads/thread-1/task-drafts`, {
      method: "POST",
      cookie,
      headers: { "X-Bitig-Actor": "spoofed-actor" },
      bodyJson: { distilledAt: DISTILLED_AT },
    });
    expect(response.status).toBe(200);

    const task = await (await req(`/api/tasks/${taskId}`, { cookie })).json<Task>();
    expect(task).toMatchObject({ createdBy: "Dev User", updatedBy: "Dev User", pendingApproval: true });
    expect(task.activity).toEqual([
      expect.objectContaining({
        action: "created",
        actor: "Dev User",
        userId: profile.id,
        userAvatarUrl: AVATAR_URL,
      }),
    ]);
    expect(await store.getTaskRunProfile(taskId)).toMatchObject({ source: "agent", updatedBy: profile.id });
  });
});
