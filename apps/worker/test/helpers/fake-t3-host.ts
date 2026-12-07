/** A fake T3 MCP host with one thread, enough of the protocol to launch, stop and continue a run. */

const THREAD_ID = "thread-failover-e2e";
const MCP_SESSION = "fake-t3-session";

export interface FakeModel {
  readonly providerInstanceId: string;
  readonly model: string;
}

export interface FakeT3Host {
  fetch: typeof fetch;
  /** Ends the thread's turn as failed with `text` as the error T3 reports. */
  stop(text: string): void;
  /** Ends the thread's turn successfully; the next launch or message starts a new one. */
  finish(): void;
  launchedModels(): FakeModel[];
  switchedModels(): FakeModel[];
  sentMessages(): string[];
  /** The first message of each launched thread: the run prompt. */
  launchedPrompts(): string[];
  /** Thread IDs T3 was asked to interrupt. */
  interruptedThreads(): string[];
  /** Answers every later call to tool `name` with a JSON-RPC error, as an unreachable or failing host would. */
  failTool(name: string): void;
}

interface JsonRpcRequest {
  id?: number | string;
  method: string;
  params?: { name: string; arguments: Record<string, unknown> };
}

function modelOf(selection: unknown): FakeModel {
  const { instanceId, model } = selection as { instanceId: string; model: string };
  return { providerInstanceId: instanceId, model };
}

function initialized(id: JsonRpcRequest["id"], headers: Record<string, string>): Response {
  const result = {
    protocolVersion: "2025-06-18",
    capabilities: { tools: {} },
    serverInfo: { name: "fake-t3", version: "1" },
  };
  return Response.json({ jsonrpc: "2.0", id, result }, { headers });
}

export function createFakeT3Host(models: readonly FakeModel[]): FakeT3Host {
  const calls: { name: string; arguments: Record<string, unknown> }[] = [];
  let stopText: string | undefined;
  let finished = false;
  const failingTools = new Set<string>();

  const called = (name: string): Record<string, unknown>[] =>
    calls.filter((call) => call.name === name).map((call) => call.arguments);

  const capabilities = (): Record<string, unknown> => ({
    providers: models.map((entry) => ({
      providerInstanceId: entry.providerInstanceId,
      driverKind: entry.providerInstanceId === "codex" ? "codex" : "claude",
      canRunChildTask: true,
      models: [{ id: entry.model }],
    })),
  });

  const threadRead = (): Record<string, unknown> => {
    const status = stopText ? "failed" : finished ? "completed" : "running";
    const items = stopText ? [{ position: 0, type: "error", title: "Turn failed", text: stopText }] : [];
    return {
      thread: {
        id: THREAD_ID,
        status,
        activeRunId: stopText || finished ? null : "run-1",
        pendingRequestCount: 0,
        itemCount: items.length,
      },
      recentRuns: [{ status }],
      items,
      hasMore: false,
    };
  };

  /** Launching or messaging the thread starts a new turn, so the earlier stop is over. */
  const restarted = (result: Record<string, unknown>): Record<string, unknown> => {
    stopText = undefined;
    finished = false;
    return result;
  };

  const answers: Record<string, (args: Record<string, unknown>) => Record<string, unknown>> = {
    orchestrator_capabilities: capabilities,
    t3_thread_launch: () => restarted({ threadId: THREAD_ID }),
    t3_thread_send: () => restarted({ ok: true }),
    // Nothing is listed, so every run is read from its thread.
    t3_thread_list: () => ({ threads: [] }),
    t3_thread_read: threadRead,
    t3_pending_request: () => ({ requestIds: [] }),
    t3_worktree_list: () => ({ refs: [] }),
    t3_thread_configure: (args) => ({ threadId: args.threadId, modelSelection: args.modelSelection }),
  };

  const answerTo = (name: string, args: Record<string, unknown>): Record<string, unknown> =>
    answers[name]?.(args) ?? { ok: true };

  return {
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "DELETE") return new Response(null, { status: 204 });
      if (request.method !== "POST") return new Response(null, { status: 405 });
      const body = await request.json<JsonRpcRequest>();
      const headers = { "mcp-session-id": MCP_SESSION };
      if (body.method === "notifications/initialized") return new Response(null, { status: 202, headers });
      if (body.method === "initialize") return initialized(body.id, headers);
      const name = body.params?.name ?? "";
      const args = body.params?.arguments ?? {};
      calls.push({ name, arguments: args });
      if (failingTools.has(name)) {
        return Response.json(
          { jsonrpc: "2.0", id: body.id, error: { code: -32000, message: `${name} failed` } },
          { headers },
        );
      }
      const payload = answerTo(name, args);
      return Response.json(
        { jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: JSON.stringify(payload) }] } },
        { headers },
      );
    },
    stop: (text) => {
      stopText = text;
    },
    finish: () => {
      finished = true;
    },
    launchedModels: () => called("t3_thread_launch").map((args) => modelOf(args.modelSelection)),
    switchedModels: () =>
      called("t3_thread_configure")
        .filter((args) => args.modelSelection)
        .map((args) => modelOf(args.modelSelection)),
    sentMessages: () => called("t3_thread_send").map((args) => String(args.message)),
    launchedPrompts: () => called("t3_thread_launch").map((args) => String(args.message)),
    interruptedThreads: () => called("t3_thread_interrupt").map((args) => String(args.threadId)),
    failTool: (name) => {
      failingTools.add(name);
    },
  };
}
