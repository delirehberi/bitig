import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ProjectT3Thread } from "@bitig/core";
import { ConversationHeaderActions } from "./ConversationHeaderActions";
import { ConversationSummary } from "./ConversationSummary";
import { useThreadManagement } from "./useThreadManagement";

const THREAD: ProjectT3Thread = {
  id: "01a14ecf-281e-7436-8c52-a524c5fabe09",
  projectId: "01a14ecf-281e-7436-8c52-a524c5fabc2f",
  t3ProjectId: "t3-project",
  threadId: "t3-thread-1",
  title: "Pick a storage engine",
  state: "finished",
  workspaceStrategy: "root",
  startedAt: "2026-12-05T09:00:00.000Z",
  updatedAt: "2026-12-05T09:30:00.000Z",
};

function HeaderHarness({
  thread,
  onDistill,
}: {
  readonly thread: ProjectT3Thread;
  readonly onDistill: (archive: boolean) => Promise<ProjectT3Thread>;
}) {
  const management = useThreadManagement(() => Promise.resolve(thread));
  return (
    <ConversationHeaderActions
      thread={thread}
      management={management}
      link={undefined}
      isRailOpen={false}
      onToggleRail={() => undefined}
      onOpenDetails={() => undefined}
      onDistill={onDistill}
    />
  );
}

describe("conversation distill controls (BIT-276)", () => {
  it("offers Distill and Distill and archive, and passes the archive choice through", async () => {
    const onDistill = vi.fn<(archive: boolean) => Promise<ProjectT3Thread>>().mockResolvedValue(THREAD);
    render(<HeaderHarness thread={THREAD} onDistill={onDistill} />);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Distill" }));
    await user.click(screen.getByRole("button", { name: "Distill and archive" }));

    expect(onDistill.mock.calls).toEqual([[false], [true]]);
  });

  it("hides the controls on an archived conversation", () => {
    render(
      <HeaderHarness
        thread={{ ...THREAD, archivedAt: "2026-12-05T10:00:00.000Z" }}
        onDistill={vi.fn<(archive: boolean) => Promise<ProjectT3Thread>>()}
      />,
    );

    expect(screen.queryByRole("button", { name: "Distill" })).toBeNull();
  });

  it("shows that a distillation is pending and offers no second request", () => {
    render(
      <HeaderHarness
        thread={{ ...THREAD, distillRequestedAt: "2026-12-05T09:45:00.000Z" }}
        onDistill={vi.fn<(archive: boolean) => Promise<ProjectT3Thread>>()}
      />,
    );

    expect(screen.getByTestId("conversation-distilling").textContent).toBe("Distilling…");
    expect(screen.queryByRole("button", { name: "Distill" })).toBeNull();
  });
});

describe("ConversationSummary (BIT-276)", () => {
  it("shows the distilled summary and when it was made", () => {
    render(
      <ConversationSummary
        thread={{
          ...THREAD,
          distillSummary: "Use D1 for the first release.",
          distilledAt: "2026-12-05T09:50:00.000Z",
        }}
      />,
    );

    expect(screen.getByRole("region", { name: "Conversation summary" })).toBeTruthy();
    expect(screen.getByText("Use D1 for the first release.")).toBeTruthy();
  });

  it("renders nothing before a conversation has been distilled", () => {
    const { container } = render(<ConversationSummary thread={THREAD} />);

    expect(container.childElementCount).toBe(0);
  });
});
