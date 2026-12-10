import { whereYouLeftOff, type Project, type Task } from "@bitig/core";
import { describe, expect, it } from "vitest";
import { formatDayLabel, formatFullTimestamp, formatTimeAgo } from "../domain/time-ago";

const NOW = new Date(2026, 9, 22, 15, 0);

function localIso(day: number, hour: number, minute = 0): string {
  return new Date(2026, 9, day, hour, minute).toISOString();
}

describe("formatTimeAgo", () => {
  it("reads minutes, hours and calendar days, and falls back for invalid dates", () => {
    expect(formatTimeAgo(NOW.toISOString(), NOW)).toBe("just now");
    expect(formatTimeAgo(localIso(22, 14, 55), NOW)).toBe("5 minutes ago");
    expect(formatTimeAgo(localIso(22, 12), NOW)).toBe("3 hours ago");
    expect(formatTimeAgo(localIso(21, 9), NOW)).toBe("yesterday");
    expect(formatTimeAgo(localIso(18, 9), NOW)).toBe("4 days ago");
    expect(formatTimeAgo(new Date().toISOString())).toBe("just now");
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

describe("whereYouLeftOff compatibility", () => {
  it("keeps the core helper available for existing consumers", () => {
    const project: Project = {
      id: "01940000-0000-7000-8000-000000000001",
      name: "Alpha",
      key: "ALP",
      description: "",
      kind: "paid",
      createdAt: localIso(1, 9),
      updatedAt: localIso(1, 9),
    };
    const task: Task = {
      id: "01940000-0000-7000-8000-000000000011",
      projectId: project.id,
      title: "Existing task",
      description: "",
      status: "todo",
      isPublic: false,
      createdAt: localIso(1, 9),
      updatedAt: localIso(22, 11),
      number: 1,
    };

    expect(whereYouLeftOff([project], [task]).recent[0]?.task).toBe(task);
  });
});
