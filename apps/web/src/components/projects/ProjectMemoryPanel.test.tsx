import type { ProjectMemoryEntry } from "@bitig/core";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RoleOptionsContext } from "../../domain/task-roles";
import * as memoryService from "../../services/project-memory";
import { ProjectMemoryPanel } from "./ProjectMemoryPanel";

vi.mock("../../services/project-memory", () => ({
  listProjectMemory: vi.fn(),
  searchProjectMemory: vi.fn(),
  createProjectMemory: vi.fn(),
  updateProjectMemory: vi.fn(),
  deleteProjectMemory: vi.fn(),
  verifyProjectMemory: vi.fn(),
  resolveProjectMemoryContradiction: vi.fn(),
}));

const PROJECT_ID = "01940000-0000-7000-8000-000000000001";
const TIMESTAMP = "2026-12-07T00:00:00.000Z";

const ENTRY_ARCHITECTURE: ProjectMemoryEntry = {
  id: "mem-arch",
  projectId: PROJECT_ID,
  kind: "architecture",
  title: "Worker routes live in Hono",
  body: "Every REST route mounts in apps/worker/src/index.ts.",
  tags: ["worker", "api"],
  roleScope: "developer",
  status: "active",
  sourceTaskId: "task-230",
  sourceRoleId: "developer",
  sourceCommit: "9c359c4d5ac392ffb8ac611788c31b3e01511f43",
  supersededBy: null,
  verifiedAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
  anchors: ["apps/worker/src/index.ts"],
  authoritative: true,
  contradiction: null,
};

const ENTRY_GOTCHA: ProjectMemoryEntry = {
  id: "mem-gotcha",
  projectId: PROJECT_ID,
  kind: "gotcha",
  title: "Vectorize metadata indexes first",
  body: "Create metadata indexes before upserting vectors.",
  tags: ["vectorize", "api"],
  roleScope: "all",
  status: "needs_verify",
  sourceTaskId: null,
  sourceRoleId: "code-reviewer",
  sourceCommit: "c71387a",
  supersededBy: null,
  verifiedAt: null,
  updatedAt: TIMESTAMP,
  anchors: ["apps/worker/wrangler.jsonc"],
  authoritative: false,
  contradiction: {
    proposedTitle: "Vectorize indexes require async wait",
    proposedBody: "Wait for processedUpToMutation after creating metadata indexes.",
    proposedTags: ["vectorize"],
    proposedAnchors: ["apps/worker/wrangler.jsonc"],
    reason: "Newer handoff clarified async propagation.",
    sourceTaskId: "task-230",
    sourceRoleId: "developer",
    sourceCommit: "6c4dece",
    flaggedAt: TIMESTAMP,
  },
};

function renderPanel(canEdit = true) {
  return render(
    <RoleOptionsContext.Provider
      value={[
        { templateId: "developer", name: "Developer" },
        { templateId: "code-reviewer", name: "Code Reviewer" },
      ]}
    >
      <ProjectMemoryPanel projectId={PROJECT_ID} projectKey="BIT" canEdit={canEdit} />
    </RoleOptionsContext.Provider>,
  );
}

describe("ProjectMemoryPanel (#BIT-234)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(memoryService.listProjectMemory).mockResolvedValue({
      entries: [ENTRY_ARCHITECTURE, ENTRY_GOTCHA],
      taskCodes: { "task-230": "BIT-230" },
    });
  });

  it("groups entries by kind, displays source/anchors, and marks authoritative entries", async () => {
    renderPanel();

    expect(await screen.findByRole("heading", { name: "Architecture" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Gotchas" })).toBeInTheDocument();

    const archCard = screen.getByText("Worker routes live in Hono").closest("article");
    expect(archCard).not.toBeNull();
    if (!archCard) return;

    expect(within(archCard).getByText("Authoritative")).toBeInTheDocument();
    expect(within(archCard).getByRole("link", { name: "BIT-230" })).toBeInTheDocument();
    expect(within(archCard).getByText("Developer")).toBeInTheDocument();
    expect(within(archCard).getByText("9c359c4")).toBeInTheDocument();
    expect(within(archCard).getByText("apps/worker/src/index.ts")).toBeInTheDocument();

    const gotchaCard = screen.getByText("Vectorize metadata indexes first").closest("article");
    expect(gotchaCard).not.toBeNull();
    if (!gotchaCard) return;
    expect(within(gotchaCard).queryByText("Authoritative")).not.toBeInTheDocument();
    expect(within(gotchaCard).getByText("Flagged contradiction")).toBeInTheDocument();
    expect(within(gotchaCard).getByText("Code Reviewer")).toBeInTheDocument();
  });

  it("filters by status, contradictions, and tags, and runs search via searchProjectMemory", async () => {
    vi.mocked(memoryService.searchProjectMemory).mockResolvedValue({
      entries: [ENTRY_GOTCHA],
      taskCodes: {},
      usedSearchEndpoint: true,
    });

    renderPanel();
    await screen.findByText("Worker routes live in Hono");

    // Status filter: Needs verify
    await userEvent.click(screen.getByRole("button", { name: /Needs verify/i }));
    expect(screen.queryByText("Worker routes live in Hono")).not.toBeInTheDocument();
    expect(screen.getByText("Vectorize metadata indexes first")).toBeInTheDocument();

    // Reset to All and filter by tag
    await userEvent.click(screen.getByRole("button", { name: /^All\s+\d+$/i }));
    const tagFilterGroup = screen.getByRole("group", { name: "Filter by tag" });
    await userEvent.click(within(tagFilterGroup).getByRole("button", { name: "worker" }));
    expect(screen.getByText("Worker routes live in Hono")).toBeInTheDocument();
    expect(screen.queryByText("Vectorize metadata indexes first")).not.toBeInTheDocument();

    // Clear tag filter and run search
    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    const searchInput = screen.getByRole("searchbox", { name: "Search memory entries" });
    await userEvent.type(searchInput, "metadata");
    await userEvent.click(screen.getByRole("button", { name: "Search" }));

    expect(memoryService.searchProjectMemory).toHaveBeenCalledWith(
      PROJECT_ID,
      { q: "metadata" },
      expect.any(AbortSignal),
    );
    expect(await screen.findByText(/Showing 1 result for/i)).toBeInTheDocument();
    expect(screen.queryByText("Worker routes live in Hono")).not.toBeInTheDocument();
    expect(screen.getByText("Vectorize metadata indexes first")).toBeInTheDocument();
  });

  it("creates an authoritative entry from the dialog", async () => {
    const createdEntry: ProjectMemoryEntry = {
      ...ENTRY_ARCHITECTURE,
      id: "mem-new",
      kind: "command",
      title: "Run make check",
      body: "Runs lint, typecheck, build, and test.",
      tags: ["ci"],
      anchors: ["Makefile"],
      authoritative: true,
    };
    vi.mocked(memoryService.createProjectMemory).mockResolvedValue(createdEntry);

    renderPanel(true);
    await screen.findByText("Worker routes live in Hono");

    await userEvent.click(screen.getByRole("button", { name: "New entry" }));
    const createDialog = screen.getByRole("dialog", { name: "New memory entry" });
    await userEvent.selectOptions(within(createDialog).getByLabelText("Kind"), "command");
    await userEvent.type(within(createDialog).getByLabelText("Title"), "Run make check");
    await userEvent.type(within(createDialog).getByLabelText("Details"), "Runs lint, typecheck, build, and test.");
    await userEvent.type(within(createDialog).getByLabelText("Tags (comma-separated)"), "ci");
    await userEvent.type(within(createDialog).getByLabelText(/File anchors/i), "Makefile");
    await userEvent.click(within(createDialog).getByRole("button", { name: "Create entry" }));

    expect(memoryService.createProjectMemory).toHaveBeenCalledWith(
      PROJECT_ID,
      expect.objectContaining({
        kind: "command",
        title: "Run make check",
        authoritative: true,
        tags: ["ci"],
        anchors: ["Makefile"],
      }),
    );
    expect(await screen.findByText("Run make check")).toBeInTheDocument();
  });

  it("marks an entry verified and resolves a flagged contradiction", async () => {
    const verifiedEntry: ProjectMemoryEntry = {
      ...ENTRY_GOTCHA,
      status: "active",
      verifiedAt: TIMESTAMP,
    };
    const resolvedEntry: ProjectMemoryEntry = {
      ...ENTRY_GOTCHA,
      title: "Vectorize indexes require async wait",
      body: "Wait for processedUpToMutation after creating metadata indexes.",
      status: "active",
      verifiedAt: TIMESTAMP,
      authoritative: true,
      contradiction: null,
    };
    vi.mocked(memoryService.verifyProjectMemory).mockResolvedValue(verifiedEntry);
    vi.mocked(memoryService.resolveProjectMemoryContradiction).mockResolvedValue({
      entry: resolvedEntry,
      superseded: null,
    });

    renderPanel(true);
    await screen.findByText("Vectorize metadata indexes first");

    const gotchaCard = screen.getByText("Vectorize metadata indexes first").closest("article");
    expect(gotchaCard).not.toBeNull();
    if (!gotchaCard) return;

    await userEvent.click(within(gotchaCard).getByRole("button", { name: "Mark verified" }));
    expect(memoryService.verifyProjectMemory).toHaveBeenCalledWith(PROJECT_ID, ENTRY_GOTCHA.id);

    await userEvent.click(within(gotchaCard).getByRole("button", { name: "Resolve contradiction" }));
    const resolveDialog = screen.getByRole("dialog", { name: /Resolve flagged contradiction/i });
    await userEvent.click(within(resolveDialog).getByRole("button", { name: "Confirm resolution" }));
    expect(memoryService.resolveProjectMemoryContradiction).toHaveBeenCalledWith(
      PROJECT_ID,
      ENTRY_GOTCHA.id,
      expect.objectContaining({ action: "apply_proposed" }),
    );
    expect(await screen.findByText("Vectorize indexes require async wait")).toBeInTheDocument();
  });

  it("edits an entry as authoritative and deletes an entry after confirmation", async () => {
    const editedEntry: ProjectMemoryEntry = {
      ...ENTRY_GOTCHA,
      title: "Human edited gotcha",
      authoritative: true,
    };
    vi.mocked(memoryService.updateProjectMemory).mockResolvedValue(editedEntry);
    vi.mocked(memoryService.deleteProjectMemory).mockResolvedValue(undefined);

    renderPanel(true);
    await screen.findByText("Vectorize metadata indexes first");

    const gotchaCard = screen.getByText("Vectorize metadata indexes first").closest("article");
    expect(gotchaCard).not.toBeNull();
    if (!gotchaCard) return;

    await userEvent.click(within(gotchaCard).getByRole("button", { name: "Edit" }));
    const editDialog = screen.getByRole("dialog", { name: "Edit memory entry" });
    const titleInput = within(editDialog).getByLabelText("Title");
    await userEvent.clear(titleInput);
    await userEvent.type(titleInput, "Human edited gotcha");
    await userEvent.click(within(editDialog).getByRole("button", { name: "Save authoritative edit" }));

    expect(memoryService.updateProjectMemory).toHaveBeenCalledWith(
      PROJECT_ID,
      ENTRY_GOTCHA.id,
      expect.objectContaining({ title: "Human edited gotcha", authoritative: true }),
    );
    expect(await screen.findByText("Human edited gotcha")).toBeInTheDocument();

    const deleteCard = screen.getByText("Human edited gotcha").closest("article");
    expect(deleteCard).not.toBeNull();
    if (!deleteCard) return;
    await userEvent.click(within(deleteCard).getByRole("button", { name: "Delete" }));
    await userEvent.click(within(deleteCard).getByRole("button", { name: "Confirm delete" }));
    expect(memoryService.deleteProjectMemory).toHaveBeenCalledWith(PROJECT_ID, ENTRY_GOTCHA.id);
    expect(screen.queryByText("Human edited gotcha")).not.toBeInTheDocument();
  });

  it("hides write controls for viewers (canEdit = false)", async () => {
    renderPanel(false);
    await screen.findByText("Worker routes live in Hono");

    expect(screen.queryByRole("button", { name: "New entry" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark verified" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Resolve contradiction" })).not.toBeInTheDocument();
  });
});
