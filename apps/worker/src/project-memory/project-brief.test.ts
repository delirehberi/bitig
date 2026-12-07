import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ORGANISATION_ID, PROJECT_BRIEF_CHAR_MAX } from "@bitig/core";
import { D1ProjectBriefStore, D1ProjectMemoryStore, D1Storage } from "@bitig/storage-d1";
import { applyD1Migrations } from "../../test/helpers/d1-migrations";
import {
  createProjectBriefGenerator,
  loadProjectBrief,
  type GenerateProjectBrief,
  type ProjectBriefDeps,
} from "./project-brief";

const MEMORY_CLOCK = Date.parse("2026-12-07T00:00:00.000Z");
const GENERATED_CLOCK = Date.parse("2026-12-07T01:00:00.000Z");
const LATER_CLOCK = Date.parse("2026-12-07T02:00:00.000Z");

const storage = new D1Storage({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID });

function briefDeps(
  overrides: Partial<ProjectBriefDeps> & { readonly generate: GenerateProjectBrief },
): ProjectBriefDeps {
  return {
    briefs: new D1ProjectBriefStore(env.DB),
    memory: new D1ProjectMemoryStore(env.DB, { now: () => MEMORY_CLOCK }),
    now: () => GENERATED_CLOCK,
    ...overrides,
  };
}

async function newProject(): Promise<string> {
  const project = await storage.createProject({ name: "Brief project" });
  return project.id;
}

describe("loadProjectBrief", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB);
  });

  it("generates the brief once and reuses it while memory has not changed", async () => {
    const projectId = await newProject();
    await new D1ProjectMemoryStore(env.DB, { now: () => MEMORY_CLOCK }).create(projectId, {
      kind: "command",
      title: "Check",
      body: "Run make check.",
      tags: [],
    });
    const generate = vi.fn<GenerateProjectBrief>(() => Promise.resolve("Generated brief."));
    const deps = briefDeps({ generate });

    expect(await loadProjectBrief(deps, projectId)).toBe("Generated brief.");
    expect(await loadProjectBrief(deps, projectId)).toBe("Generated brief.");
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("regenerates after a memory change and uses the new brief", async () => {
    const projectId = await newProject();
    const memory = new D1ProjectMemoryStore(env.DB, { now: () => MEMORY_CLOCK });
    await memory.create(projectId, { kind: "architecture", title: "Stack", body: "Hono.", tags: [] });
    const generate = vi
      .fn<GenerateProjectBrief>()
      .mockResolvedValueOnce("Brief before the change.")
      .mockResolvedValueOnce("Brief after the change.");
    const deps = briefDeps({ generate });
    expect(await loadProjectBrief(deps, projectId)).toBe("Brief before the change.");

    const laterMemory = new D1ProjectMemoryStore(env.DB, { now: () => LATER_CLOCK });
    await laterMemory.create(projectId, { kind: "gotcha", title: "Migrations", body: "Never rename.", tags: [] });
    expect(await loadProjectBrief({ ...deps, now: () => LATER_CLOCK }, projectId)).toBe("Brief after the change.");
    expect(generate).toHaveBeenCalledTimes(2);
  });

  it("keeps a pinned brief and never calls the model for it", async () => {
    const projectId = await newProject();
    await new D1ProjectBriefStore(env.DB).savePinned(projectId, "Written by a person.", GENERATED_CLOCK);
    await new D1ProjectMemoryStore(env.DB, { now: () => MEMORY_CLOCK }).create(projectId, {
      kind: "command",
      title: "Check",
      body: "Run make check.",
      tags: [],
    });
    const generate = vi.fn<GenerateProjectBrief>(() => Promise.resolve("Generated brief."));

    expect(await loadProjectBrief(briefDeps({ generate }), projectId)).toBe("Written by a person.");
    expect(generate).not.toHaveBeenCalled();
  });

  it("falls back to the previous brief when regeneration fails", async () => {
    const projectId = await newProject();
    await new D1ProjectBriefStore(env.DB).saveGenerated(projectId, "Previous brief.", GENERATED_CLOCK);
    await new D1ProjectMemoryStore(env.DB, { now: () => LATER_CLOCK }).create(projectId, {
      kind: "command",
      title: "Check",
      body: "Run make check.",
      tags: [],
    });
    const generate = vi.fn<GenerateProjectBrief>(() => Promise.reject(new Error("model timeout")));

    expect(await loadProjectBrief({ ...briefDeps({ generate }), now: () => LATER_CLOCK }, projectId)).toBe(
      "Previous brief.",
    );
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("returns no brief when none exists and regeneration fails", async () => {
    const projectId = await newProject();
    await new D1ProjectMemoryStore(env.DB, { now: () => MEMORY_CLOCK }).create(projectId, {
      kind: "command",
      title: "Check",
      body: "Run make check.",
      tags: [],
    });
    const generate = vi.fn<GenerateProjectBrief>(() => Promise.reject(new Error("model timeout")));

    expect(await loadProjectBrief(briefDeps({ generate }), projectId)).toBeUndefined();
  });

  it("starts the run without a brief when the brief store cannot be read", async () => {
    const projectId = await newProject();
    const unreadable = { get: () => Promise.reject(new Error("no such table: project_briefs")) };
    const generate = vi.fn<GenerateProjectBrief>(() => Promise.resolve("Unused."));
    const deps = briefDeps({ generate, briefs: unreadable as unknown as D1ProjectBriefStore });

    expect(await loadProjectBrief(deps, projectId)).toBeUndefined();
    expect(generate).not.toHaveBeenCalled();
  });

  it("stores an empty brief without calling the model when memory has no active entries", async () => {
    const projectId = await newProject();
    const generate = vi.fn<GenerateProjectBrief>(() => Promise.resolve("Unused."));

    expect(await loadProjectBrief(briefDeps({ generate }), projectId)).toBe("");
    expect(generate).not.toHaveBeenCalled();
  });
});

describe("createProjectBriefGenerator", () => {
  it("caps a model answer that runs past the brief size limit", async () => {
    const run = vi.fn(() => Promise.resolve({ response: "x".repeat(PROJECT_BRIEF_CHAR_MAX * 2) }));
    const generate = createProjectBriefGenerator({ run } as unknown as Pick<Ai, "run">);

    const brief = await generate([
      {
        id: "entry-1",
        projectId: "project-1",
        kind: "architecture",
        title: "Stack",
        body: "Hono.",
        tags: [],
        roleScope: "all",
        status: "active",
        sourceTaskId: null,
        sourceRoleId: null,
        sourceCommit: null,
        supersededBy: null,
        verifiedAt: null,
        updatedAt: "2026-12-07T00:00:00.000Z",
        anchors: [],
      },
    ]);
    expect(brief.length).toBe(PROJECT_BRIEF_CHAR_MAX);
  });

  it("rejects an answer without text so the caller keeps the previous brief", async () => {
    const run = vi.fn(() => Promise.resolve({}));
    const generate = createProjectBriefGenerator({ run } as unknown as Pick<Ai, "run">);

    await expect(generate([])).rejects.toThrow("project brief model returned no text");
  });
});
