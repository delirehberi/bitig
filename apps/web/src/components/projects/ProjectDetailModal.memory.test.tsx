import type { Project } from "@bitig/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProjectDetailModal } from "./ProjectDetailModal";

vi.mock("./ProjectMemoryPanel", () => ({
  ProjectMemoryPanel: ({ canEdit }: { readonly canEdit: boolean }) => (
    <div data-testid="memory-panel">{canEdit ? "memory-editor" : "memory-viewer"}</div>
  ),
}));

vi.mock("./ProjectFeedbackPanel", () => ({
  ProjectFeedbackPanel: ({ canEdit }: { readonly canEdit: boolean }) => (
    <div data-testid="feedback-panel">{canEdit ? "feedback-editor" : "feedback-viewer"}</div>
  ),
}));

const TIMESTAMP = "2026-12-07T00:00:00.000Z";

const PROJECT: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Bitig App",
  description: "Manage tasks",
  kind: "open_source",
  key: "BIT",
  resources: [],
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

function renderModal(props: {
  memoryEnabled?: boolean;
  canEditMemory?: boolean;
  feedbackFormsEnabled?: boolean;
}) {
  return render(
    <ProjectDetailModal
      project={PROJECT}
      tasks={[]}
      onClose={vi.fn()}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onSelectTasks={vi.fn()}
      {...props}
    />,
  );
}

describe("ProjectDetailModal Memory tab (#BIT-234)", () => {
  it("hides the Memory tab when memoryEnabled is false", () => {
    renderModal({ memoryEnabled: false, feedbackFormsEnabled: false });
    expect(screen.queryByRole("tab", { name: "Memory" })).not.toBeInTheDocument();
  });

  it("switches to the Memory panel and back to Details", async () => {
    renderModal({ memoryEnabled: true, canEditMemory: true, feedbackFormsEnabled: true });

    expect(screen.getByRole("tab", { name: "Details", selected: true })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Memory" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Feedback" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: "Memory" }));

    expect(screen.getByRole("tab", { name: "Memory", selected: true })).toBeInTheDocument();
    expect(screen.getByTestId("memory-panel")).toHaveTextContent("memory-editor");
    expect(screen.queryByText("Manage tasks")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("tab", { name: "Details" }));

    expect(screen.getByText("Manage tasks")).toBeInTheDocument();
    expect(screen.queryByTestId("memory-panel")).not.toBeInTheDocument();
  });

  it("passes read-only access to the Memory panel for viewers", async () => {
    renderModal({ memoryEnabled: true, canEditMemory: false });

    await userEvent.click(screen.getByRole("tab", { name: "Memory" }));

    expect(screen.getByTestId("memory-panel")).toHaveTextContent("memory-viewer");
  });
});
