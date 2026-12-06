import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ConversationMessages } from "./ConversationMessages";
import { placeTasksByTurn, tasksForConversation, toReviewTask } from "./conversation-tasks";
import { at, draft, message, PROJECT, THREAD } from "./helpers/drafts";

const TWO_TURNS = [
  message(0, "user", 0),
  message(1, "assistant", 5),
  message(2, "user", 10),
  message(3, "assistant", 15),
];

describe("tasksForConversation (BIT-275)", () => {
  it("keeps only this conversation's tasks, by either thread ID, oldest first", () => {
    const tasks = [
      draft(2, 4, { sourceThreadId: THREAD.threadId }),
      draft(1, 3),
      draft(3, 2, { sourceThreadId: "another" }),
    ];

    expect(tasksForConversation(tasks, THREAD).map((task) => task.number)).toEqual([1, 2]);
  });
});

describe("placeTasksByTurn (BIT-275)", () => {
  it("puts each task after the last message of the turn that created it", () => {
    const placed = placeTasksByTurn(TWO_TURNS, [draft(1, 2), draft(2, 3), draft(3, 12)]);

    expect(placed.afterPosition.get(1)?.map((task) => task.number)).toEqual([1, 2]);
    expect(placed.afterPosition.get(3)?.map((task) => task.number)).toEqual([3]);
    expect(placed.trailing).toEqual([]);
  });

  it("keeps a draft dated before the first prompt in the first turn", () => {
    const placed = placeTasksByTurn([message(0, "user", 5), message(1, "assistant", 6)], [draft(1, 4)]);

    expect(placed.afterPosition.get(1)).toHaveLength(1);
  });

  it("shows drafts at the end when no message can anchor them", () => {
    expect(placeTasksByTurn([], [draft(1, 1)]).trailing).toHaveLength(1);
  });
});

describe("toReviewTask (BIT-275)", () => {
  it("maps awaiting, approved and rejected drafts", () => {
    const approved = draft(1, 1);
    delete approved.pendingApproval;
    const cases = [
      [draft(1, 1), "pending", "Awaiting approval"],
      [approved, "approved", "Approved"],
      [draft(1, 1, { status: "archived" }), "rejected", "Rejected"],
    ] as const;

    for (const [task, state, statusLabel] of cases) {
      expect(toReviewTask(task, PROJECT, undefined)).toMatchObject({ code: "BIT-1", state, statusLabel });
    }
  });
});

describe("ConversationMessages with drafts (BIT-275)", () => {
  it("renders a turn's drafts between that turn and the next prompt", () => {
    render(
      <ConversationMessages
        thread={{ ...THREAD, updatedAt: at(15) }}
        messages={TWO_TURNS}
        isLoading={false}
        error={null}
        link={undefined}
        tasks={[draft(1, 2)]}
        renderTaskGroup={(group) => <p>drafted {group.map((task) => task.title).join(", ")}</p>}
      />,
    );

    const items = within(screen.getByRole("list", { name: "Messages" })).getAllByRole("listitem");
    expect(items[2]).toHaveTextContent("drafted Draft 1");
    expect(items[3]).toHaveTextContent("message 2");
  });
});
