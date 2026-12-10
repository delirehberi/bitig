import type { Project, T3ProjectActiveSession, Task } from "@bitig/core";
import { describe, expect, it } from "vitest";
import { resolveProjectActiveSessions } from "./activeSessions";

const TIMESTAMP = "2026-01-01T00:00:00.000Z";
const PROJECT: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Alpha",
  description: "",
  kind: "hobby",
  key: "ALP",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};
const TASK: Task = {
  id: "01940000-0000-7000-8000-000000000011",
  projectId: PROJECT.id,
  title: "Umbrella",
  description: "",
  status: "in_progress",
  number: 391,
  isPublic: false,
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

describe("resolveProjectActiveSessions for orphan siblings (#BIT-439)", () => {
  it("resolves an orphan with its tracked task's code and host, but no task of its own", () => {
    const orphan: T3ProjectActiveSession = {
      threadId: "thread-helper",
      projectId: PROJECT.id,
      hostId: "host-a",
      t3ProjectId: "t3-alpha",
      state: "working",
      title: "ALP-391 continue via Claude",
      orphanOfTaskId: TASK.id,
      updatedAt: TIMESTAMP,
    };

    const [entry] = resolveProjectActiveSessions(PROJECT, [TASK], [], [orphan]);

    expect(entry).toMatchObject({
      threadId: "thread-helper",
      hostId: "host-a",
      orphanOfTaskId: TASK.id,
      orphanOfTaskCode: "ALP-391",
      title: "ALP-391 continue via Claude",
    });
    expect(entry?.taskId).toBeUndefined();
    expect(entry?.taskCode).toBeUndefined();
  });

  it("leaves a plain untracked session without orphan fields", () => {
    const plain: T3ProjectActiveSession = {
      threadId: "thread-plain",
      projectId: PROJECT.id,
      hostId: "host-a",
      t3ProjectId: "t3-alpha",
      state: "working",
      title: "Ad-hoc refactor",
    };

    const [entry] = resolveProjectActiveSessions(PROJECT, [TASK], [], [plain]);

    expect(entry?.orphanOfTaskId).toBeUndefined();
    expect(entry?.hostId).toBeUndefined();
  });
});
