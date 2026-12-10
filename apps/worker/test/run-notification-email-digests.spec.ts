import { describe, expect, it } from "vitest";
import { groupRunEmailDigests } from "../src/background/run-notification-emails";
import type { PendingRunEmailRow } from "../src/background/run-notification-emails";

describe("run notification email digests", () => {
  it("groups ten alerts for one person into a single task-linked digest", () => {
    const rows: PendingRunEmailRow[] = Array.from({ length: 10 }, (_, index) => ({
      id: `queue-${String(index)}`,
      user_id: "user-1",
      email: "person@example.com",
      task_title: `Task ${String(index)}`,
      project_key: "BIT",
      task_number: index + 1,
      task_id: `task-${String(index)}`,
      detail: JSON.stringify({ kind: "question", question: "private prompt text" }),
    }));

    const digests = groupRunEmailDigests(rows, "https://bitig.test");

    expect(digests.size).toBe(1);
    const digest = digests.get("user-1");
    expect(digest?.items).toHaveLength(10);
    expect(digest?.items[0]).toMatchObject({
      eventTitle: "Agent asked a question",
      taskRef: "BIT-1",
      taskUrl: "https://bitig.test/tasks?task=BIT-1",
    });
    expect(JSON.stringify(digest?.items)).not.toContain("private prompt text");
  });
});
