import type { Project, Task } from "@bitig/core";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { formatDayLabel, formatFullTimestamp, formatTimeAgo } from "../domain/time-ago";
import { WhereYouLeftOff } from "./WhereYouLeftOff";

const NOW = new Date(2026, 9, 22, 15, 0);

function localIso(day: number, hour: number, minute = 0): string {
  return new Date(2026, 9, day, hour, minute).toISOString();
}

const ALPHA: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Alpha",
  key: "ALP",
  description: "",
  kind: "paid",
  createdAt: localIso(1, 9),
  updatedAt: localIso(1, 9),
};

const BETA: Project = { ...ALPHA, id: "01940000-0000-7000-8000-000000000002", name: "Beta", key: "BET" };

function task(n: number, project: Project, updatedAt: string, overrides: Partial<Task> = {}): Task {
  return {
    id: `01940000-0000-7000-8000-0000000000${String(10 + n)}`,
    projectId: project.id,
    title: `Task ${String(n)}`,
    description: "",
    status: "todo",
    isPublic: false,
    createdAt: localIso(1, 9),
    updatedAt,
    number: n,
    ...overrides,
  };
}

describe("formatTimeAgo", () => {
  it("reads minutes, hours and calendar days, and falls back for invalid dates", () => {
    expect(formatTimeAgo(NOW.toISOString(), NOW)).toBe("just now");
    expect(formatTimeAgo(localIso(22, 14, 55), NOW)).toBe("5 minutes ago");
    expect(formatTimeAgo(localIso(22, 12), NOW)).toBe("3 hours ago");
    expect(formatTimeAgo(localIso(21, 9), NOW)).toBe("yesterday");
    expect(formatTimeAgo(localIso(18, 9), NOW)).toBe("4 days ago");
    expect(formatTimeAgo( new Date().toISOString())).toBe("just now");
    expect(formatTimeAgo("not-a-date", NOW)).toBe("not-a-date");
    expect(formatFullTimestamp("not-a-date")).toBe("not-a-date");
  });
});

describe("formatDayLabel", () => {
  it("names today and yesterday, and dates older days", () => {
    expect(formatDayLabel(localIso(22, 9), NOW)).toBe("Today");
    expect(formatDayLabel(localIso(21, 23), NOW)).toBe("Yesterday");
    expect(formatDayLabel(localIso(20, 9), NOW)).toBe("Tue 20 Oct");
  });
});

describe("WhereYouLeftOff", () => {
  it("renders nothing without tasks", () => {
    const { container } = render(<WhereYouLeftOff projects={[ALPHA]} tasks={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("lists the most recently touched tasks as links with their codes, newest first", () => {
    window.history.replaceState(null, "", "/app");
    const tasks = [
      task(1, ALPHA, localIso(20, 10)),
      task(2, BETA, localIso(21, 16)),
      task(3, BETA, localIso(22, 11)),
    ];
    render(<WhereYouLeftOff projects={[ALPHA, BETA]} tasks={tasks} />);

    const recent = screen.getByRole("region", { name: "Recent" });
    const links = within(recent).getAllByRole("link");
    expect(links).toHaveLength(3);
    expect(links[0]).toHaveAttribute("href", "/app?task=BET-3");
    expect(links[0]).toHaveTextContent("BET-3");
    expect(links[0]).toHaveTextContent("Task 3");
    expect(links[1]).toHaveAttribute("href", "/app?task=BET-2");
    expect(links[2]).toHaveAttribute("href", "/app?task=ALP-1");
  });

  it("includes in-progress tasks, which the Agents working now list also shows", () => {
    render(<WhereYouLeftOff projects={[ALPHA]} tasks={[task(1, ALPHA, localIso(22, 9), { status: "in_progress" })]} />);
    expect(screen.getByTestId("left-off-recent")).toHaveTextContent("Task 1");
  });
});
