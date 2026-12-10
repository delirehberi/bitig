import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { settleOrphanT3Session } from "../../services/t3";
import type { ResolvedProjectActiveSession } from "./activeSessions";
import { ProjectActiveSessionsList } from "./ProjectActiveSessionsList";

vi.mock("../../services/t3", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, settleOrphanT3Session: vi.fn() };
});

const PROJECT_ID = "01940000-0000-7000-8000-000000000001";
const TASK_ID = "01940000-0000-7000-8000-000000000011";

const PRIMARY: ResolvedProjectActiveSession = {
  threadId: "thread-umbrella",
  projectId: PROJECT_ID,
  state: "working",
  taskId: TASK_ID,
  taskCode: "ALP-391",
  title: "Umbrella work",
};

const ORPHAN: ResolvedProjectActiveSession = {
  threadId: "thread-helper",
  projectId: PROJECT_ID,
  state: "working",
  title: "ALP-391 continue via Claude",
  hostId: "host-a",
  orphanOfTaskId: TASK_ID,
  orphanOfTaskCode: "ALP-391",
};

function renderList(sessions: readonly ResolvedProjectActiveSession[]) {
  return render(<ProjectActiveSessionsList projectId={PROJECT_ID} sessions={sessions} />);
}

describe("ProjectActiveSessionsList orphan siblings (#BIT-439)", () => {
  beforeEach(() => {
    vi.mocked(settleOrphanT3Session).mockReset();
  });

  it("keeps the task's primary session linked and badges the helper as an orphan", () => {
    renderList([PRIMARY, ORPHAN]);

    const list = screen.getByTestId(`project-t3-sessions-${PROJECT_ID}`);
    expect(within(list).getByRole("link", { name: /Umbrella work/ })).toBeInTheDocument();
    expect(within(list).getByText("orphan · not tracked · of ALP-391")).toBeInTheDocument();
    expect(within(list).getAllByRole("button", { name: "Settle" })).toHaveLength(1);
    expect(within(list).queryByRole("link", { name: /continue via Claude/ })).not.toBeInTheDocument();
  });

  it("settles the orphan on its host and removes its row", async () => {
    vi.mocked(settleOrphanT3Session).mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderList([PRIMARY, ORPHAN]);

    await act(async () => {
      await user.click(screen.getByRole("button", { name: "Settle" }));
    });

    expect(settleOrphanT3Session).toHaveBeenCalledWith("thread-helper", "host-a");
    expect(screen.queryByText("ALP-391 continue via Claude")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Umbrella work/ })).toBeInTheDocument();
  });

  it("keeps the orphan row and shows the error when settling fails", async () => {
    vi.mocked(settleOrphanT3Session).mockRejectedValue(new Error("host unreachable"));
    const user = userEvent.setup();
    renderList([ORPHAN]);

    await act(async () => {
      await user.click(screen.getByRole("button", { name: "Settle" }));
    });

    expect(screen.getByText("ALP-391 continue via Claude")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("host unreachable");
  });
});
