import { InMemoryStorage, T3_PERMISSION_REQUIRED_MESSAGE, T3_REQUEST_UNKNOWN_MESSAGE } from "@bitig/core";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NotificationTracker } from "../../services/notification-triggers";
import { makeRun } from "../tasks/TaskT3Section.fixtures";
import { resolveWorkspaceActiveSessions } from "../projects/activeSessions";
import { buildAttentionItems } from "./dashboard-model";
import { NeedsYouRow } from "./NeedsYouRow";

describe("Needs you request explanations (#BIT-394)", () => {
  it.each([T3_PERMISSION_REQUIRED_MESSAGE, "Include migration?"])(
    "shows and notifies the request: %s",
    async (question) => {
      const storage = new InMemoryStorage();
      const project = await storage.createProject({ name: "Bitig" });
      const task = await storage.saveTask({ projectId: project.id, title: "Check permissions" });
      const waitingTask = { ...task, needsHuman: question };
      const run = { ...makeRun(task.id, "waiting_for_approval"), link: "https://t3.example/thread" };
      const input = {
        projects: [project],
        tasks: [waitingTask],
        runs: [run],
        sessions: resolveWorkspaceActiveSessions([project], [waitingTask], [run]),
      };
      const item = buildAttentionItems(input)[0];
      expect(item).toBeDefined();
      if (!item) throw new Error("Expected a waiting request in Needs you");
      render(<NeedsYouRow item={item} now={new Date()} locationHref="/app" />);
      expect(screen.getByText(question)).toBeInTheDocument();
      expect(screen.getByText("Answer in T3").closest("a")).toHaveAttribute("href", run.link);
      const tracker = new NotificationTracker();
      tracker.observeTasks([task]);
      const notifications = tracker.handleEvent(
        { type: "task.updated", task: waitingTask },
        {
          forTask: () => ({ ref: "BIT-394", title: task.title }),
          forTaskId: () => undefined,
        },
      );
      expect(notifications.find((notification) => notification.trigger === "needsHuman")?.body).toContain(question);
      expect(buildAttentionItems({ ...input, tasks: [task], runs: [], sessions: [] })).toEqual([]);
    },
  );

  it("explains a project-thread request it has not read instead of showing waiting alone", () => {
    const items = buildAttentionItems({
      projects: [],
      tasks: [],
      runs: [],
      sessions: [
        {
          threadId: "thread",
          projectId: "project",
          title: "Discussion",
          state: "waiting_for_approval",
          link: "https://t3.example/thread",
        },
      ],
    });
    expect(items[0]?.detail).toBe(T3_REQUEST_UNKNOWN_MESSAGE);
  });
});
