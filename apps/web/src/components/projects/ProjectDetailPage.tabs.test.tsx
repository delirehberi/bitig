import type { Project } from "@bitig/core";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ProjectDetailPage } from "./ProjectDetailPage";

vi.mock("./ProjectMemoryPanel", () => ({
  ProjectMemoryPanel: ({ canEdit }: { readonly canEdit: boolean }) => (
    <div data-testid="memory-panel">{canEdit ? "memory-editor" : "memory-viewer"}</div>
  ),
}));

vi.mock("./ProjectBriefPanel", () => ({
  ProjectBriefPanel: () => <div data-testid="brief-panel" />,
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

function renderPage(props: {
  readonly tab?: "details" | "memory" | "feedback";
  readonly memoryEnabled?: boolean;
  readonly canEditMemory?: boolean;
  readonly feedbackFormsEnabled?: boolean;
  readonly canEditFeedbackForms?: boolean;
}) {
  return render(
    <ProjectDetailPage
      project={PROJECT}
      tasks={[]}
      tab={props.tab ?? "details"}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onSelectTasks={vi.fn()}
      {...props}
    />,
  );
}

describe("ProjectDetailPage tabs", () => {
  it("hides the tab strip when Memory and Feedback are disabled", () => {
    renderPage({ memoryEnabled: false, feedbackFormsEnabled: false });
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
  });

  it("renders the Memory panel from the tab prop and marks the Memory tab selected", () => {
    renderPage({ memoryEnabled: true, canEditMemory: true, feedbackFormsEnabled: true, tab: "memory" });

    expect(screen.getByRole("tab", { name: "Memory", selected: true })).toBeInTheDocument();
    expect(screen.getByTestId("memory-panel")).toHaveTextContent("memory-editor");
    expect(screen.queryByText("Manage tasks")).not.toBeInTheDocument();
  });

  it("passes read-only access to the Memory panel for viewers", () => {
    renderPage({ memoryEnabled: true, canEditMemory: false, tab: "memory" });
    expect(screen.getByTestId("memory-panel")).toHaveTextContent("memory-viewer");
  });

  it("renders the Feedback panel from the tab prop", () => {
    renderPage({ feedbackFormsEnabled: true, canEditFeedbackForms: true, tab: "feedback" });

    expect(screen.getByRole("tab", { name: "Feedback", selected: true })).toBeInTheDocument();
    expect(screen.getByTestId("feedback-panel")).toHaveTextContent("feedback-editor");
  });

  it("passes read-only access to the Feedback panel for viewers", () => {
    renderPage({ feedbackFormsEnabled: true, canEditFeedbackForms: false, tab: "feedback" });
    expect(screen.getByTestId("feedback-panel")).toHaveTextContent("feedback-viewer");
  });

  it("falls back to Overview when the requested tab is unavailable", () => {
    renderPage({ memoryEnabled: false, feedbackFormsEnabled: false, tab: "memory" });
    expect(screen.getByText("Manage tasks")).toBeInTheDocument();
    expect(screen.queryByTestId("memory-panel")).not.toBeInTheDocument();
  });
});
