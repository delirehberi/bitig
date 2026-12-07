import { describe, expect, it } from "vitest";
import { DESCRIPTION_MAX } from "./constants";
import { FEEDBACK_SUBMISSION_BODY_MAX, feedbackTaskActor, taskFromFeedbackSubmission } from "./feedback";

const PROJECT_ID = "0192f0c8-7b4a-7c3e-9f12-3456789abcdf";

describe("taskFromFeedbackSubmission", () => {
  it("creates a pending task with feedback + form default labels, quoted body, footer, and NO submitter email", () => {
    const form = {
      projectId: PROJECT_ID,
      name: "Website Widget",
      defaultLabels: ["triage", "feedback", "ux"],
      defaultPriority: "medium" as const,
    };

    const taskInput = taskFromFeedbackSubmission(form, {
      title: "Keyboard shortcut `k` does not work in Firefox",
      body: "Steps to reproduce:\n1. Open the board\n2. Press k\n\nNothing happens.",
      category: "Bug",
      submitterEmail: "secret-visitor@example.com",
      submitterName: "Alice Visitor",
      pageUrl: "https://app.example.com/board",
    });

    expect(taskInput).toEqual({
      projectId: PROJECT_ID,
      title: "Keyboard shortcut `k` does not work in Firefox",
      description: [
        "> Steps to reproduce:",
        "> 1. Open the board",
        "> 2. Press k",
        ">",
        "> Nothing happens.",
        "",
        "- **Form:** Website Widget",
        "- **Category:** Bug",
        "- **Page URL:** https://app.example.com/board",
      ].join("\n"),
      status: "todo",
      isPublic: false,
      pendingApproval: true,
      labels: ["feedback", "triage", "ux"],
      priority: "medium",
    });

    expect(taskInput.description).not.toContain("secret-visitor@example.com");
    expect(taskInput.description).not.toContain("Alice Visitor");
    expect(feedbackTaskActor(form)).toBe("feedback:Website Widget");
  });

  it("omits optional footer lines when category and pageUrl are absent", () => {
    const taskInput = taskFromFeedbackSubmission(
      {
        projectId: PROJECT_ID,
        name: "Public Link",
      },
      {
        title: "Add CSV export",
        body: "Would love to export tasks as CSV.",
      },
    );

    expect(taskInput.description).toBe(
      "> Would love to export tasks as CSV.\n\n- **Form:** Public Link",
    );
    expect(taskInput.labels).toEqual(["feedback"]);
    expect(taskInput.pendingApproval).toBe(true);
    expect("priority" in taskInput).toBe(false);
  });

  it("respects DESCRIPTION_MAX if quoted lines approach the task description limit", () => {
    const manyNewlines = "\n".repeat(FEEDBACK_SUBMISSION_BODY_MAX - 2);
    const body = `a${manyNewlines}b`;
    const taskInput = taskFromFeedbackSubmission(
      {
        projectId: PROJECT_ID,
        name: "Public Link",
      },
      {
        title: "Long multiline body",
        body,
      },
    );
    expect(taskInput.description?.length).toBeLessThanOrEqual(DESCRIPTION_MAX);
    expect(taskInput.description).toContain("- **Form:** Public Link");
  });
});
