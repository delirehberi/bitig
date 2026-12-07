import type { Task } from "@bitig/core";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FeatureFlagsProvider } from "../../domain/feature-context";
import { TaskMentionsProvider } from "../../domain/task-mentions-context";
import * as t3Service from "../../services/t3";
import { MemoryStorage } from "../../test/notification-fixtures";
import { readConversationTaskSeed } from "../conversations/conversation-model";
import { TaskDetailPage } from "./TaskDetailPage";
import {
  makeRun,
  renderTaskDetailPage,
  setupTaskDetailPageFixture,
  type TaskDetailPageFixture,
} from "./TaskDetailPage/test-helpers";

describe("TaskDetailPage side rail and mobile details strip", () => {
  let fixture: TaskDetailPageFixture;

  beforeEach(async () => {
    fixture = await setupTaskDetailPageFixture();
  });

  it("gives the side rail a wide grid track and lets its content shrink instead of overflowing", () => {
    renderTaskDetailPage(fixture);

    const rail = screen.getByRole("complementary", { name: "Task details" });
    const shell = rail.parentElement;
    expect(shell?.className).toContain("md:grid-cols-[minmax(0,1fr)_340px]");
    expect(rail.className).toContain("min-w-0");
    expect(rail.className).toContain("md:overflow-y-auto");
  });

  it("collapses Depends on until it is opened", async () => {
    const user = userEvent.setup();
    renderTaskDetailPage(fixture);

    const dependsToggle = screen.getByRole("button", { name: "Depends on" });
    expect(dependsToggle).toHaveAttribute("aria-expanded", "false");
    await user.click(dependsToggle);
    expect(dependsToggle).toHaveAttribute("aria-expanded", "true");
  });

  it("displays agent run card, project, priority, subtasks progress, and toggles mobile details strip", async () => {
    const { task } = fixture;
    const user = userEvent.setup();
    const run = makeRun(task.id, "waiting_for_approval");
    vi.spyOn(t3Service, "fetchTaskT3Run").mockResolvedValue({ run, pendingQuestions: [] });

    renderTaskDetailPage(fixture, { agentRun: run });

    const rail = screen.getByRole("complementary", { name: "Task details" });
    expect(within(rail).getByTestId("rail-agent-run-card")).toHaveTextContent("Waiting for input");
    expect(within(rail).getByText("1 of 2")).toBeInTheDocument();
    expect(within(rail).getByText("High")).toBeInTheDocument();

    const toggle = within(rail).getByTestId("mobile-details-toggle");
    const content = within(rail).getByTestId("task-rail-content");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(content.className).toContain("hidden");

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(content.className).toContain("block");
  });

  it("renders task-header and run-header notification toggles outside the collapsed mobile rail and keeps them in sync (BIT-290)", async () => {
    const { storage, project, task } = fixture;
    const user = userEvent.setup();
    const run = makeRun(task.id, "working");
    vi.spyOn(t3Service, "fetchTaskT3Run").mockResolvedValue({ run, pendingQuestions: [] });

    const onNotificationLevelChange = vi.fn().mockResolvedValue(undefined);
    const { rerender } = renderTaskDetailPage(fixture, {
      agentRun: run,
      onNotificationLevelChange,
    });

    const rail = screen.getByRole("complementary", { name: "Task details" });
    const railContent = within(rail).getByTestId("task-rail-content");
    // Mobile rail starts collapsed (`hidden`), proving both toggles remain accessible on mobile.
    expect(railContent.className).toContain("hidden");

    const taskHeaderToggle = screen.getByRole("combobox", { name: "Task run notifications" });
    const runHeaderToggle = await screen.findByRole("combobox", { name: "Run notifications" });

    expect(railContent.contains(taskHeaderToggle)).toBe(false);
    expect(railContent.contains(runHeaderToggle)).toBe(false);
    expect(taskHeaderToggle).toHaveValue("");
    expect(runHeaderToggle).toHaveValue("");

    await user.selectOptions(taskHeaderToggle, "milestones");
    expect(onNotificationLevelChange).toHaveBeenCalledWith(task, "milestones");

    const updatedTask: Task = { ...task, runNotificationLevel: "milestones" };
    rerender(
      <FeatureFlagsProvider mode="cloudflare">
        <TaskMentionsProvider projects={[project]} tasks={[updatedTask]}>
          <TaskDetailPage
            task={updatedTask}
            projects={[project]}
            storage={storage}
            agentRun={run}
            onEdit={vi.fn()}
            onDelete={vi.fn()}
            onComplete={vi.fn()}
            onStatusChange={vi.fn()}
            onNotificationLevelChange={onNotificationLevelChange}
          />
        </TaskMentionsProvider>
      </FeatureFlagsProvider>,
    );

    expect(screen.getByRole("combobox", { name: "Task run notifications" })).toHaveValue(
      "milestones",
    );
    expect(screen.getByRole("combobox", { name: "Run notifications" })).toHaveValue("milestones");

    await user.selectOptions(screen.getByRole("combobox", { name: "Run notifications" }), "silent");
    expect(onNotificationLevelChange).toHaveBeenCalledWith(updatedTask, "silent");
  });

  it("opens a planning conversation seeded with the task code and description from Discuss this task (#BIT-274)", async () => {
    MemoryStorage.install();
    try {
      const user = userEvent.setup();
      renderTaskDetailPage(fixture);

      const actionRow = screen.getByTestId("task-action-row");
      const discussLink = within(actionRow).getByRole("link", { name: "Discuss this task" });
      expect(discussLink).toHaveAttribute("href", "/projects/BIT/conversations?new=1&discuss=BIT-1");

      await user.click(discussLink);
      expect(`${window.location.pathname}${window.location.search}`).toBe(
        "/projects/BIT/conversations?new=1&discuss=BIT-1",
      );
      expect(readConversationTaskSeed("BIT-1")).toEqual({
        code: "BIT-1",
        title: "Add a full-page task detail view",
        description: "The task detail modal has outgrown a dialog.",
        status: "in_progress",
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
