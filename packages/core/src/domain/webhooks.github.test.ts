import { describe, expect, it } from "vitest";
import { createTestRuntime } from "../testing/fixtures";
import { buildWebhook } from "./entities";
import { extractTaskFromWebhookPayload } from "./webhooks";

function githubWebhook() {
  return buildWebhook(
    { projectId: "01900000-0000-7000-8000-000000000001", name: "GitHub", provider: "github" },
    createTestRuntime(),
  );
}

describe("GitHub webhook extraction", () => {
  it("builds a numbered task with repository and link metadata from an issue", () => {
    const input = extractTaskFromWebhookPayload(githubWebhook(), {
      issue: {
        number: 7,
        title: "Broken build",
        body: "It fails.",
        html_url: "https://github.com/acme/app/issues/7",
        labels: [{ name: "bug" }],
      },
      repository: { full_name: "acme/app" },
    });

    expect(input.title).toBe("#7 Broken build");
    expect(input.description).toBe(
      "It fails.\n\n- **Repository:** acme/app\n- **GitHub Link:** https://github.com/acme/app/issues/7",
    );
    expect(input.labels).toEqual(["github", "bug"]);
  });

  it("does not repeat the number of an already numbered pull request title", () => {
    const input = extractTaskFromWebhookPayload(githubWebhook(), {
      pull_request: { number: 9, title: "#9 Fix build" },
    });

    expect(input.title).toBe("#9 Fix build");
    expect(input.description).toBe("");
  });

  it("uses the first line of a pushed commit message as the title", () => {
    const input = extractTaskFromWebhookPayload(githubWebhook(), {
      head_commit: { message: "Release 1.0\n\nNotes", url: "https://github.com/acme/app/commit/1" },
    });

    expect(input.title).toBe("Release 1.0");
    expect(input.description).toBe("- **GitHub Link:** https://github.com/acme/app/commit/1");
  });
});
