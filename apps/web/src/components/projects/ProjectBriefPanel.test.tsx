import { PROJECT_BRIEF_CHAR_MAX } from "@bitig/core";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as projectMemoryService from "../../services/project-memory";
import type { ProjectBrief } from "../../services/project-memory";
import { ProjectBriefPanel } from "./ProjectBriefPanel";

vi.mock("../../services/project-memory", () => ({
  getProjectBrief: vi.fn(),
  saveProjectBrief: vi.fn(),
  unpinProjectBrief: vi.fn(),
}));

const PROJECT_ID = "01940000-0000-7000-8000-000000000001";
const GENERATED_AT = "2026-12-07T00:00:00.000Z";

const AUTO_BRIEF: ProjectBrief = {
  body: "## Stack\nHono on Cloudflare Workers.",
  pinned: false,
  generatedAt: GENERATED_AT,
  stale: false,
};

const STALE_BRIEF: ProjectBrief = { ...AUTO_BRIEF, stale: true };
const PINNED_BRIEF: ProjectBrief = { ...AUTO_BRIEF, body: "Human-written brief.", pinned: true };

function renderPanel(canEdit = true) {
  return render(<ProjectBriefPanel projectId={PROJECT_ID} canEdit={canEdit} />);
}

function mockLoadedBrief(brief: ProjectBrief | null) {
  vi.mocked(projectMemoryService.getProjectBrief).mockResolvedValue(brief);
}

describe("ProjectBriefPanel (#BIT-403)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows the empty state explaining auto-generation, with no pinned or stale badge", async () => {
    mockLoadedBrief(null);

    renderPanel();

    expect(await screen.findByText(/Bitig generates one automatically on the next role-bound run/)).toBeInTheDocument();
    expect(screen.queryByText("Pinned")).not.toBeInTheDocument();
    expect(screen.queryByText("Auto-generated")).not.toBeInTheDocument();
  });

  it("renders an auto-generated brief as Markdown with its generated time and no stale badge", async () => {
    mockLoadedBrief(AUTO_BRIEF);

    renderPanel(false);

    expect(await screen.findByRole("heading", { name: "Stack" })).toBeInTheDocument();
    expect(screen.getByText("Auto-generated")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`Generated ${new Date(GENERATED_AT).toLocaleString()}`))).toBeInTheDocument();
    expect(screen.queryByText("Stale")).not.toBeInTheDocument();
  });

  it("flags an auto-generated brief as stale when memory changed after it was generated", async () => {
    mockLoadedBrief(STALE_BRIEF);

    renderPanel(false);

    expect(await screen.findByText("Stale")).toBeInTheDocument();
  });

  it("shows a pinned brief without a stale badge and lets an editor unpin it", async () => {
    mockLoadedBrief(PINNED_BRIEF);
    vi.mocked(projectMemoryService.unpinProjectBrief).mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderPanel();

    expect(await screen.findByText("Pinned")).toBeInTheDocument();
    expect(screen.queryByText("Stale")).not.toBeInTheDocument();

    mockLoadedBrief(AUTO_BRIEF);
    await user.click(screen.getByRole("button", { name: "Unpin" }));

    await waitFor(() => {
      expect(projectMemoryService.unpinProjectBrief).toHaveBeenCalledWith(PROJECT_ID);
    });
    expect(await screen.findByText("Auto-generated")).toBeInTheDocument();
  });

  it("edits and pins the brief with the trimmed body, then leaves edit mode", async () => {
    mockLoadedBrief(AUTO_BRIEF);
    vi.mocked(projectMemoryService.saveProjectBrief).mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "Edit & pin" }));
    const textarea = screen.getByLabelText("Brief (Markdown)");
    expect(textarea).toHaveValue(AUTO_BRIEF.body);

    fireEvent.change(textarea, { target: { value: "  Pinned by a person.  " } });
    mockLoadedBrief(PINNED_BRIEF);
    await user.click(screen.getByRole("button", { name: "Save & pin" }));

    await waitFor(() => {
      expect(projectMemoryService.saveProjectBrief).toHaveBeenCalledWith(PROJECT_ID, "Pinned by a person.");
    });
    expect(await screen.findByText("Pinned")).toBeInTheDocument();
    expect(screen.queryByLabelText("Brief (Markdown)")).not.toBeInTheDocument();
  });

  it("disables Save & pin past the 8,000-character limit and shows the counter", async () => {
    mockLoadedBrief(AUTO_BRIEF);
    const user = userEvent.setup();
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "Edit & pin" }));
    fireEvent.change(screen.getByLabelText("Brief (Markdown)"), {
      target: { value: "x".repeat(PROJECT_BRIEF_CHAR_MAX + 1) },
    });

    expect(
      screen.getByText(`${String(PROJECT_BRIEF_CHAR_MAX + 1)} / ${String(PROJECT_BRIEF_CHAR_MAX)} characters`),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save & pin" })).toBeDisabled();
  });

  it("keeps the editor open and shows the error when pinning fails", async () => {
    mockLoadedBrief(AUTO_BRIEF);
    vi.mocked(projectMemoryService.saveProjectBrief).mockRejectedValue(new Error("Server exploded"));
    const user = userEvent.setup();
    renderPanel();

    await user.click(await screen.findByRole("button", { name: "Edit & pin" }));
    await user.click(screen.getByRole("button", { name: "Save & pin" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Server exploded");
    expect(screen.getByLabelText("Brief (Markdown)")).toBeInTheDocument();
  });

  it("shows viewers the brief read-only, with no edit or unpin controls", async () => {
    mockLoadedBrief(PINNED_BRIEF);

    renderPanel(false);

    expect(await screen.findByText("Human-written brief.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit & pin" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Unpin" })).not.toBeInTheDocument();
  });

  it("shows viewers the empty state without any write controls", async () => {
    mockLoadedBrief(null);

    renderPanel(false);

    expect(await screen.findByText(/Bitig generates one automatically/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit & pin" })).not.toBeInTheDocument();
  });

  it("shows a load error instead of the brief when the brief cannot be fetched", async () => {
    vi.mocked(projectMemoryService.getProjectBrief).mockRejectedValue(new Error("Network down"));

    renderPanel();

    expect(await screen.findByRole("alert")).toHaveTextContent("Network down");
    expect(screen.queryByRole("button", { name: "Edit & pin" })).not.toBeInTheDocument();
  });
});
