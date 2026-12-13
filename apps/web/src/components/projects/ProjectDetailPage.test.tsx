import type { ComponentProps } from "react";
import type { Project, Task } from "@bitig/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProjectCard } from "./ProjectCard";
import { ProjectDetailPage } from "./ProjectDetailPage";

const TIMESTAMP = "2026-01-01T00:00:00.000Z";

const PROJECT: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Bitig App",
  description: " Manage **MCP** and web tasks",
  kind: "open_source",
  key: "BIT",
  resources: [{ type: "repository", label: "GitHub", url: "https://github.com/acme/bitig" }],
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

const TASKS: Task[] = [
  {
    id: "01940000-0000-7000-8000-000000000011",
    projectId: PROJECT.id,
    title: "Ship v1",
    description: "",
    status: "done",
    isPublic: false,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
  },
  {
    id: "01940000-0000-7000-8000-000000000012",
    projectId: PROJECT.id,
    title: "Approve release",
    description: "",
    status: "todo",
    needsHuman: "Sign off on changelog",
    isPublic: false,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
  },
];

function renderPage(overrides: Partial<ComponentProps<typeof ProjectDetailPage>> = {}): ReturnType<typeof render> {
  return render(
    <ProjectDetailPage
      project={PROJECT}
      tasks={TASKS}
      tab="details"
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onSelectTasks={vi.fn()}
      {...overrides}
    />,
  );
}

describe("ProjectDetailPage", () => {
  it("shows project details, Markdown description, links, and task summary", () => {
    renderPage();

    expect(screen.getByTestId("project-detail-page")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Bitig App" })).toBeInTheDocument();
    expect(screen.getByText("open source")).toBeInTheDocument();
    expect(screen.getAllByText("BIT").length).toBeGreaterThan(0);
    expect(screen.getByText("MCP")).toHaveProperty("tagName", "STRONG");
    expect(screen.getByRole("link", { name: "GitHub" })).toHaveAttribute("href", "https://github.com/acme/bitig");
    expect(screen.getByText(/1 task/i)).toBeInTheDocument();
  });

  it("invokes Edit, Delete, and View tasks handlers", async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    const onSelectTasks = vi.fn();

    renderPage({ onEdit, onDelete, onSelectTasks });

    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledWith(PROJECT);

    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledWith(PROJECT);

    await user.click(screen.getByRole("button", { name: "View tasks" }));
    expect(onSelectTasks).toHaveBeenCalledWith(PROJECT.id);
  });

  it("counts archived tasks as completed in ProjectCard and ProjectDetailPage", () => {
    const tasksWithArchived: Task[] = [
      ...TASKS,
      {
        id: "01940000-0000-7000-8000-000000000013",
        projectId: PROJECT.id,
        title: "Archived v0",
        description: "",
        status: "archived",
        isPublic: false,
        createdAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
      },
    ];

    render(
      <>
        <ProjectCard
          project={PROJECT}
          tasks={tasksWithArchived}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onSelect={vi.fn()}
        />
        <ProjectDetailPage
          project={PROJECT}
          tasks={tasksWithArchived}
          tab="details"
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onSelectTasks={vi.fn()}
        />
      </>,
    );

    expect(
      screen.getByText((_, node) => node?.tagName === "SPAN" && node.textContent === "2 / 3 tasks"),
    ).toBeInTheDocument();
    expect(
      screen.getByText((_, node) => node?.tagName === "SPAN" && node.textContent === "2 / 3 done (1 open)"),
    ).toBeInTheDocument();
  });

  it("links the ProjectCard title to the project detail page", () => {
    render(<ProjectCard project={PROJECT} tasks={TASKS} onEdit={vi.fn()} onDelete={vi.fn()} onSelect={vi.fn()} />);

    expect(screen.getByRole("link", { name: PROJECT.name })).toHaveAttribute("href", "/projects/BIT");
  });

  it("lets users change the project default run notification level (BIT-290)", async () => {
    const user = userEvent.setup();
    const onNotificationLevelChange = vi.fn().mockResolvedValue(undefined);

    renderPage({ onNotificationLevelChange });

    const select = screen.getByRole("combobox", { name: "Project default run notifications" });
    expect(select).toHaveValue("blocked_only");

    await user.selectOptions(select, "milestones");
    expect(onNotificationLevelChange).toHaveBeenCalledWith(PROJECT, "milestones");
  });

  it("opens a new planning conversation for the project from Discuss and omits it when archived (#BIT-274)", () => {
    const { rerender } = renderPage();

    const discussLink = screen.getByRole("link", { name: "Discuss" });
    expect(discussLink).toHaveAttribute("href", "/projects/BIT/conversations?new=1");

    rerender(
      <ProjectDetailPage
        project={{ ...PROJECT, archived: true }}
        tasks={TASKS}
        tab="details"
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onSelectTasks={vi.fn()}
      />,
    );
    expect(screen.queryByRole("link", { name: "Discuss" })).not.toBeInTheDocument();
  });

  it("exposes Overview / Memory / Feedback tab deep links when those panels are enabled", () => {
    renderPage({ memoryEnabled: true, feedbackFormsEnabled: true, tab: "details" });

    expect(screen.getByRole("tab", { name: "Overview", selected: true })).toHaveAttribute("href", "/projects/BIT");
    expect(screen.getByRole("tab", { name: "Memory" })).toHaveAttribute("href", "/projects/BIT?tab=memory");
    expect(screen.getByRole("tab", { name: "Feedback" })).toHaveAttribute("href", "/projects/BIT?tab=feedback");
  });
});
