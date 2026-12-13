import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openHarness, type Harness } from "./harness";

describe("cross-umbrella dependsOn warning (#BIT-335)", () => {
  let harness: Harness;
  const call: Harness["call"] = (name, args) => harness.call(name, args);
  const task: Harness["task"] = (name, args) => harness.task(name, args);

  beforeEach(async () => {
    harness = await openHarness();
  });

  afterEach(async () => {
    await harness.close();
  });

  it("warns when a child under one umbrella depends on a child under another", async () => {
    await call("create_project", { name: "Bitig", key: "BIT" });
    const umbrellaA = await task("add_task", { projectId: "BIT", title: "Umbrella A" });
    const umbrellaB = await task("add_task", { projectId: "BIT", title: "Umbrella B" });
    const blocker = await task("add_task", {
      projectId: "BIT",
      title: "Blocker child",
      parentId: umbrellaB.code,
    });
    await harness.storage.updateTask(blocker.id, { status: "done", pendingApproval: null });

    const result = await call("add_task", {
      projectId: "BIT",
      title: "Dependent child",
      parentId: umbrellaA.code,
      dependsOn: [blocker.code],
    });
    expect(result.isError).toBe(false);
    const data = result.data as { warnings?: string[] };
    expect(data.warnings?.[0]).toContain("Cross-umbrella dependency");
    expect(data.warnings?.[0]).toContain("sync_umbrella_from_base");
    expect(data.warnings?.[0]).toContain(blocker.code);
    expect(data.warnings?.[0]).toContain(umbrellaB.code);
    expect(data.warnings?.[0]).toContain(umbrellaA.code);
  });

  it("does not warn for same-umbrella siblings", async () => {
    await call("create_project", { name: "Bitig", key: "BIT" });
    const umbrella = await task("add_task", { projectId: "BIT", title: "Umbrella" });
    const first = await task("add_task", {
      projectId: "BIT",
      title: "First",
      parentId: umbrella.code,
    });
    const result = await call("add_task", {
      projectId: "BIT",
      title: "Second",
      parentId: umbrella.code,
      dependsOn: [first.code],
    });
    expect(result.isError).toBe(false);
    expect(result.data as object).not.toHaveProperty("warnings");
  });
});
