import type { StorageMode } from "@bitig/core";
import { render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_RUN_PROFILES, RunProfilesContext } from "../../domain/run-profiles";
import { fetchAllWorkQueues, fetchWorkQueues, type WorkQueueView } from "../../services/work-queue";
import type * as WorkQueueService from "../../services/work-queue";
import { WQ_LEVELS, WQ_PROJECTS } from "../dashboard/work-queue-fixtures";
import { QueuePage } from "./QueuePage";

vi.mock("../../services/work-queue", async (importActual) => ({
  ...(await importActual<typeof WorkQueueService>()),
  fetchWorkQueues: vi.fn(),
  fetchAllWorkQueues: vi.fn(),
}));

vi.mock("../../services/t3", () => ({
  fetchT3Capabilities: vi.fn(),
  fetchT3Connection: vi.fn(),
  fetchT3Hosts: vi.fn(),
}));

vi.mock("../dashboard/useT3Connected", () => ({
  useT3Connected: () => "connected",
}));

const CREATED_AT = "2026-11-16T00:00:00.000Z";
const ORG_ID = "01940000-0000-7000-8000-0000000000aa";

function queue(id: string, state: WorkQueueView["state"], prompt: string): WorkQueueView {
  return { id, orgId: ORG_ID, createdBy: "Emre", prompt, state, createdAt: CREATED_AT, updatedAt: CREATED_AT, entries: [] };
}

function renderPage({
  mode = "cloudflare",
  focusOnArrival = false,
}: { mode?: StorageMode; focusOnArrival?: boolean } = {}) {
  return render(
    <RunProfilesContext.Provider value={{ ...EMPTY_RUN_PROFILES, levels: WQ_LEVELS }}>
      <QueuePage mode={mode} projects={WQ_PROJECTS} focusOnArrival={focusOnArrival} />
    </RunProfilesContext.Provider>,
  );
}

describe("QueuePage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(fetchWorkQueues).mockResolvedValue([]);
    vi.mocked(fetchAllWorkQueues).mockResolvedValue([]);
  });

  it("shows the Plan work, Active queues, and History sections in Cloudflare mode", async () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Queue" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Plan work" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Active queues" })).toBeInTheDocument();
    const history = screen.getByRole("region", { name: "History" });
    expect(await within(history).findByText("No finished or cancelled queues yet.")).toBeInTheDocument();
  });

  it("lists only finished and cancelled queues in History", async () => {
    vi.mocked(fetchAllWorkQueues).mockResolvedValue([
      queue("q-active", "active", "Start BIT-1 to BIT-2"),
      queue("q-done", "done", "Start BIT-3"),
      queue("q-cancelled", "cancelled", "Start BIT-4"),
    ]);
    renderPage();
    const history = screen.getByRole("region", { name: "History" });
    expect(await within(history).findByText("Start BIT-3")).toBeInTheDocument();
    expect(within(history).getByText("Start BIT-4")).toBeInTheDocument();
    expect(within(history).queryByText("Start BIT-1 to BIT-2")).not.toBeInTheDocument();
  });

  it("puts the cursor in the Plan work prompt when it arrives focused", async () => {
    renderPage({ focusOnArrival: true });
    const prompt = await screen.findByRole("textbox", { name: "Which tasks should agents work on?" });
    await waitFor(() => {
      expect(prompt).toHaveFocus();
    });
  });

  it("explains that queues need Cloudflare mode, and loads nothing, in local mode", () => {
    renderPage({ mode: "local" });
    expect(screen.getByText("Work queues are available in Cloudflare mode with a connected T3 host.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "History" })).not.toBeInTheDocument();
    expect(fetchAllWorkQueues).not.toHaveBeenCalled();
  });
});
