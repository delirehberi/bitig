import type { ProjectDetailTab, TabLabel } from "./types";

export function projectDetailTabs(memoryEnabled: boolean, feedbackFormsEnabled: boolean): readonly TabLabel[] {
  return [
    ["details", "Overview"],
    ...(memoryEnabled ? [["memory", "Memory"] as const] : []),
    ...(feedbackFormsEnabled ? [["feedback", "Feedback"] as const] : []),
  ];
}

export function resolveActiveTab(requested: ProjectDetailTab, tabs: readonly TabLabel[]): ProjectDetailTab {
  return tabs.some(([tab]) => tab === requested) ? requested : "details";
}
