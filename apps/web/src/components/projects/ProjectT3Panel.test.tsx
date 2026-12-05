import {
  type Project,
  type ProjectT3Thread,
  type T3ConnectionStatus,
  type T3ModelCapability,
} from "@bitig/core";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  T3ApiError,
  fetchProjectT3Threads,
  fetchT3Capabilities,
  fetchT3Connection,
  fetchT3Hosts,
  fetchT3ProjectMappings,
  settleProjectT3Thread,
  startProjectT3Thread,
} from "../../services/t3";
import { ProjectT3Panel } from "./ProjectT3Panel";

vi.mock("../../services/t3", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    T3ApiError: actual.T3ApiError,
    fetchProjectT3Threads: vi.fn(),
    fetchT3Capabilities: vi.fn(),
    fetchT3Connection: vi.fn(),
    fetchT3Hosts: vi.fn(),
    fetchT3ProjectMappings: vi.fn(),
    settleProjectT3Thread: vi.fn(),
    startProjectT3Thread: vi.fn(),
  };
});

const TIMESTAMP = "2026-11-03T10:00:00.000Z";

const PROJECT: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Bitig",
  description: "",
  kind: "hobby",
  key: "BIT",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

const CONNECTED: T3ConnectionStatus = { connected: true, expired: false };

const CAPABILITIES: T3ModelCapability[] = [
  {
    providerInstanceId: "claudeAgent",
    displayName: "Claude",
    model: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    options: [{ id: "effort", values: ["low", "medium", "high"], default: "medium" }],
  },
  { providerInstanceId: "codex", displayName: "Codex", model: "gpt-6-sol" },
];

function makeThread(overrides: Partial<ProjectT3Thread> = {}): ProjectT3Thread {
  return {
    id: "01940000-0000-7000-8000-0000000000aa",
    projectId: PROJECT.id,
    t3ProjectId: "t3-proj",
    threadId: "thread-1",
    title: "Check the environment",
    link: "https://t3.example/threads/thread-1",
    state: "finished",
    model: "claude-opus-5-5",
    workspaceStrategy: "root",
    startedAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function mockReady(threads: ProjectT3Thread[] = []): void {
  vi.mocked(fetchT3Connection).mockResolvedValue(CONNECTED);
  vi.mocked(fetchT3ProjectMappings).mockResolvedValue([
    { projectId: PROJECT.id, t3ProjectId: "t3-proj", t3ProjectTitle: "Bitig", updatedAt: TIMESTAMP },
  ]);
  vi.mocked(fetchT3Capabilities).mockResolvedValue(CAPABILITIES);
  vi.mocked(fetchProjectT3Threads).mockResolvedValue(threads);
}

describe("ProjectT3Panel (BIT-127)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows settlement pending and removes only the settled thread", async () => {
    mockReady([makeThread(), makeThread({ id: "second", threadId: "thread-2", title: "Keep me" })]);
    let finish: () => void = () => { throw new Error("Settlement has not started"); };
    vi.mocked(settleProjectT3Thread).mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    const user = userEvent.setup();
    render(<ProjectT3Panel project={PROJECT} />);
    await screen.findByText("Check the environment");
    const firstSettle = screen.getAllByRole("button", { name: "Settle" })[0];
    if (!firstSettle) throw new Error("Missing Settle button");
    await user.click(firstSettle);
    expect(screen.getByRole("button", { name: "Settling…" })).toBeDisabled();
    expect(settleProjectT3Thread).toHaveBeenCalledWith(PROJECT.id, "thread-1", expect.any(AbortSignal));
    await act(async () => { finish(); await Promise.resolve(); });
    expect(screen.queryByText("Check the environment")).not.toBeInTheDocument();
    expect(screen.getByText("Keep me")).toBeInTheDocument();
  });

  it("keeps a failed settlement visible and allows retry", async () => {
    mockReady([makeThread({ state: "offline" })]);
    vi.mocked(settleProjectT3Thread).mockRejectedValueOnce(new Error("Host unavailable"));
    vi.mocked(settleProjectT3Thread).mockResolvedValueOnce(undefined);
    const user = userEvent.setup();
    render(<ProjectT3Panel project={PROJECT} />);
    await user.click(await screen.findByRole("button", { name: "Settle" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Host unavailable");
    expect(screen.getByText("Check the environment")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Settle" }));
    expect(screen.queryByText("Check the environment")).not.toBeInTheDocument();
  });

  it("does not restore a settled thread from an older refresh response", async () => {
    const thread = makeThread();
    mockReady([thread]);
    vi.mocked(settleProjectT3Thread).mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<ProjectT3Panel project={PROJECT} />);
    await screen.findByText(thread.title);
    let finishRefresh: (threads: ProjectT3Thread[]) => void = () => { throw new Error("Refresh has not started"); };
    vi.mocked(fetchProjectT3Threads).mockImplementationOnce(() => new Promise((resolve) => { finishRefresh = resolve; }));
    await user.click(screen.getByRole("button", { name: "Refresh project T3 threads" }));
    await user.click(screen.getByRole("button", { name: "Settle" }));
    expect(screen.queryByText(thread.title)).not.toBeInTheDocument();
    await act(async () => { finishRefresh([thread]); await Promise.resolve(); });
    expect(screen.queryByText(thread.title)).not.toBeInTheDocument();
  });

  it("aborts settlement when the panel unmounts", async () => {
    mockReady([makeThread()]);
    let signal: AbortSignal | undefined;
    vi.mocked(settleProjectT3Thread).mockImplementation((_projectId, _threadId, requestSignal) => {
      signal = requestSignal;
      return new Promise<void>((_resolve, reject) => {
        requestSignal?.addEventListener("abort", () => { reject(new DOMException("Aborted", "AbortError")); });
      });
    });
    const user = userEvent.setup();
    const view = render(<ProjectT3Panel project={PROJECT} />);
    await user.click(await screen.findByRole("button", { name: "Settle" }));
    view.unmount();
    expect(signal?.aborted).toBe(true);
  });

  it("points to Settings when T3 is not connected", async () => {
    vi.mocked(fetchT3Connection).mockResolvedValue({ connected: false });
    vi.mocked(fetchT3ProjectMappings).mockResolvedValue([]);
    render(<ProjectT3Panel project={PROJECT} />);

    expect(await screen.findByText(/connect a t3 code host in settings/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Settings" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send to T3" })).not.toBeInTheDocument();
    expect(fetchProjectT3Threads).not.toHaveBeenCalled();
  });

  it("points to Settings when the project is not mapped", async () => {
    vi.mocked(fetchT3Connection).mockResolvedValue(CONNECTED);
    vi.mocked(fetchT3ProjectMappings).mockResolvedValue([]);
    render(<ProjectT3Panel project={PROJECT} />);

    expect(await screen.findByText(/map project "bitig" to a t3 project/i)).toBeInTheDocument();
    expect(fetchProjectT3Threads).not.toHaveBeenCalled();
  });

  it("starts a thread in the project root with the chosen model and lists it", async () => {
    mockReady();
    vi.mocked(startProjectT3Thread).mockResolvedValue(
      makeThread({ threadId: "thread-new", title: "Check node", state: "working" }),
    );
    const user = userEvent.setup();
    render(<ProjectT3Panel project={PROJECT} focusComposer />);

    const composer = await screen.findByLabelText("Message for Bitig in T3");
    expect(composer).toHaveFocus();
    expect(screen.getByRole("button", { name: "Send to T3" })).toBeDisabled();

    await user.selectOptions(screen.getByLabelText("Model"), "claudeAgent::claude-opus-5-5");
    await user.selectOptions(screen.getByLabelText("T3 effort"), "str:high");
    await user.type(composer, "Check node");
    await user.click(screen.getByRole("button", { name: "Send to T3" }));

    expect(startProjectT3Thread).toHaveBeenCalledWith(PROJECT.id, {
      prompt: "Check node",
      workspaceStrategy: "root",
      modelSelection: {
        providerInstanceId: "claudeAgent",
        model: "claude-opus-5-5",
        options: [{ id: "effort", value: "high" }],
      },
    });
    const list = await screen.findByRole("list", { name: "Project T3 threads" });
    expect(within(list).getByText("Check node")).toBeInTheDocument();
    expect(composer).toHaveValue("");
  });

  it("sends with the default model and a worktree when chosen", async () => {
    mockReady();
    vi.mocked(startProjectT3Thread).mockResolvedValue(makeThread({ state: "working" }));
    const user = userEvent.setup();
    render(<ProjectT3Panel project={PROJECT} />);

    await user.type(await screen.findByLabelText("Message for Bitig in T3"), "Try a branch");
    await user.click(screen.getByRole("checkbox", { name: /isolated git worktree/i }));
    await user.click(screen.getByRole("button", { name: "Send to T3" }));

    expect(startProjectT3Thread).toHaveBeenCalledWith(PROJECT.id, {
      prompt: "Try a branch",
      workspaceStrategy: "worktree",
    });
  });

  it("shows the server error when starting fails", async () => {
    mockReady();
    vi.mocked(startProjectT3Thread).mockRejectedValue(new T3ApiError(502, "T3 host unreachable"));
    const user = userEvent.setup();
    render(<ProjectT3Panel project={PROJECT} />);

    await user.type(await screen.findByLabelText("Message for Bitig in T3"), "Check node");
    await user.click(screen.getByRole("button", { name: "Send to T3" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("T3 host unreachable");
  });

  it("displays stopReason when a project thread is failed or stopped (BIT-132)", async () => {
    mockReady([
      makeThread({
        state: "failed",
        stopReason: "Usage limit reached: Claude API rate limit reached. Try again later.",
      }),
    ]);

    render(<ProjectT3Panel project={PROJECT} />);

    expect(await screen.findByTestId("project-t3-thread-stop-reason")).toHaveTextContent(
      "Usage limit reached: Claude API rate limit reached. Try again later.",
    );
  });

  it("opens each thread as a conversation in the Conversations screen (BIT-272)", async () => {
    mockReady([makeThread()]);

    render(<ProjectT3Panel project={PROJECT} />);

    expect(
      await screen.findByRole("link", { name: 'Open "Check the environment" as a conversation' }),
    ).toHaveAttribute("href", "/projects/BIT/conversations/01940000-0000-7000-8000-0000000000aa");
  });

  it("shows read-only bound host info for non-owner members and hides host management controls (BIT-152)", async () => {
    vi.mocked(fetchT3Connection).mockResolvedValue(CONNECTED);
    vi.mocked(fetchT3Hosts).mockResolvedValue([
      {
        id: "host-laptop",
        label: "Laptop",
        mcpUrl: "https://laptop.example.com/mcp",
        issuer: "https://laptop.example.com",
        connected: true,
        kind: "user",
        projectsRoot: "~/www",
        expiresAt: "2026-12-01T00:00:00.000Z",
        expiresInDays: 20,
        expiringSoon: false,
        expired: false,
        scope: "mcp:tools",
        connectedAt: TIMESTAMP,
      },
    ]);
    vi.mocked(fetchT3ProjectMappings).mockResolvedValue([
      {
        projectId: PROJECT.id,
        hostId: "host-laptop",
        t3ProjectId: "t3-proj",
        t3ProjectTitle: "Bitig",
        workspaceRoot: "~/www/bitig",
        updatedAt: TIMESTAMP,
      },
    ]);
    vi.mocked(fetchT3Capabilities).mockResolvedValue(CAPABILITIES);
    vi.mocked(fetchProjectT3Threads).mockResolvedValue([]);

    render(<ProjectT3Panel project={PROJECT} canManageHostFolder={false} />);

    const readonlyBox = await screen.findByTestId("project-bound-host-readonly");
    expect(readonlyBox).toHaveTextContent("Laptop");
    expect(readonlyBox).toHaveTextContent("~/www/bitig");
    expect(screen.queryByRole("button", { name: "Unregister folder" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reattach on another host" })).not.toBeInTheDocument();
  });

  it("lets an owner attach an unmapped project when fetchT3Hosts returns a connected host even if project connection is unmapped (BIT-152)", async () => {
    vi.mocked(fetchT3Connection).mockResolvedValue({ connected: false });
    vi.mocked(fetchT3Hosts).mockResolvedValue([
      {
        id: "host-laptop",
        label: "Laptop",
        mcpUrl: "https://laptop.example.com/mcp",
        issuer: "https://laptop.example.com",
        connected: true,
        kind: "user",
        projectsRoot: "~/www",
        expiresAt: "2026-12-01T00:00:00.000Z",
        expiresInDays: 20,
        expiringSoon: false,
        expired: false,
        scope: "mcp:tools",
        connectedAt: TIMESTAMP,
      },
    ]);
    vi.mocked(fetchT3ProjectMappings).mockResolvedValue([]);

    render(<ProjectT3Panel project={PROJECT} canManageHostFolder />);

    expect(await screen.findByLabelText("Folder on T3 host")).toHaveValue("~/www/bitig");
    expect(screen.getByRole("button", { name: "Register" })).toBeInTheDocument();
  });

});
