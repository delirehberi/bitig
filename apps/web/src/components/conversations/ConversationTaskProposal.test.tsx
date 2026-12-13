import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ProjectT3TaskProposal } from "@bitig/core";
import { ConversationTaskProposal } from "./ConversationTaskProposal";
import { draft, PROJECT, THREAD } from "./helpers/drafts";

const DISTILLED_AT = "2026-11-03T10:30:00.000Z";
const EXISTING = draft(1, 2);
const SCHEMA_ID = "01940000-0000-7000-8000-000000000201";
const PROPOSAL: ProjectT3TaskProposal = {
  tasks: [
    { id: SCHEMA_ID, title: "Add schema", description: "Tables." },
    {
      id: "01940000-0000-7000-8000-000000000202",
      title: "Build the API",
      description: "",
      parentId: EXISTING.id,
      dependsOn: [SCHEMA_ID],
    },
  ],
};

function renderProposal(taskProposal: ProjectT3TaskProposal, onCreate = vi.fn(() => Promise.resolve())) {
  render(
    <ConversationTaskProposal
      thread={{ ...THREAD, distilledAt: DISTILLED_AT, taskProposal }}
      project={PROJECT}
      tasks={[EXISTING]}
      onCreate={onCreate}
    />,
  );
  return onCreate;
}

describe("ConversationTaskProposal (BIT-395)", () => {
  it("shows each task with its parent and dependencies, and creates the reviewed proposal", async () => {
    const onCreate = renderProposal(PROPOSAL);

    const items = within(screen.getByRole("list", { name: "Proposed tasks" })).getAllByRole("listitem");
    expect(items[1]).toHaveTextContent("Part of BIT-1 · After Add schema");
    await userEvent.setup().click(screen.getByRole("button", { name: "Create drafts" }));
    expect(onCreate).toHaveBeenCalledExactlyOnceWith(DISTILLED_AT);
  });

  it("keeps the proposal and shows the reason when creating fails", async () => {
    renderProposal(
      PROPOSAL,
      vi.fn(() => Promise.reject(new Error("Host is offline"))),
    );

    await userEvent.setup().click(screen.getByRole("button", { name: "Create drafts" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Host is offline");
    expect(screen.getByRole("button", { name: "Create drafts" })).toBeEnabled();
  });

  it("shows why a reply could not be used, without a create button", () => {
    renderProposal({ tasks: [], error: "Two proposed tasks use the same key." });

    expect(screen.getByRole("alert")).toHaveTextContent("same key");
    expect(screen.queryByRole("button", { name: "Create drafts" })).toBeNull();
  });

  it("disappears once the drafts exist", () => {
    renderProposal({ ...PROPOSAL, createdAt: DISTILLED_AT });

    expect(screen.queryByRole("region", { name: "Task proposal" })).toBeNull();
  });
});
