import { afterEach, describe, expect, it, vi } from "vitest";
import { trackEvent } from "./analytics";
import { startIdeaT3Thread, startProjectT3Thread, startTaskT3Run } from "./t3";

vi.mock("./analytics", () => ({ trackEvent: vi.fn() }));

const TASK_ID = "01940000-0000-7000-8000-000000000001";
const PROJECT_ID = "01940000-0000-7000-8000-000000000002";

describe("agent activity analytics", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("tracks agent_run_started once the Worker accepts a task run", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(Response.json({ run: {}, task: {} }))),
    );
    await startTaskT3Run(TASK_ID);
    expect(trackEvent).toHaveBeenCalledWith("agent_run_started");
  });

  it("does not track agent_run_started when the Worker rejects the run", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn<typeof fetch>()
        .mockImplementation(() => Promise.resolve(Response.json({ error: "busy" }, { status: 500 }))),
    );
    await expect(startTaskT3Run(TASK_ID)).rejects.toThrow();
    expect(trackEvent).not.toHaveBeenCalled();
  });

  it("tracks conversation_started for ideas and project conversations, but not failed starts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(Response.json({ id: "thread" }))),
    );
    await startIdeaT3Thread({ prompt: "Plan the launch" });
    await startProjectT3Thread(PROJECT_ID, { prompt: "Plan the sprint" });
    expect(trackEvent).toHaveBeenCalledTimes(2);
    expect(trackEvent).toHaveBeenNthCalledWith(1, "conversation_started");
    expect(trackEvent).toHaveBeenNthCalledWith(2, "conversation_started");

    vi.mocked(trackEvent).mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(Response.json({ error: "no" }, { status: 500 }))),
    );
    await expect(startIdeaT3Thread({ prompt: "Plan the launch" })).rejects.toThrow();
    expect(trackEvent).not.toHaveBeenCalled();
  });
});
