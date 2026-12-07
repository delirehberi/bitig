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

export function createFakeT3Host(models: readonly FakeModel[]): FakeT3Host {
  const calls: { name: string; arguments: Record<string, unknown> }[] = [];
  let stopText: string | undefined;
  let finished = false;
  const failingTools = new Set<string>();

  const called = (name: string): Record<string, unknown>[] =>
    calls.filter((call) => call.name === name).map((call) => call.arguments);

  function answer(name: string, args: Record<string, unknown>): Record<string, unknown> {
    const status = stopText ? "failed" : finished ? "completed" : "running";
    switch (name) {
      case "orchestrator_capabilities":
        return {
          providers: models.map((entry) => ({
            providerInstanceId: entry.providerInstanceId,
            driverKind: entry.providerInstanceId === "codex" ? "codex" : "claude",
            canRunChildTask: true,
            models: [{ id: entry.model }],
          })),
        };
      case "t3_thread_launch":
        stopText = undefined;
        finished = false;
        return { threadId: THREAD_ID };
      case "t3_thread_send":
        stopText = undefined;
        finished = false;
        return { ok: true };
      case "t3_thread_list":
        // Nothing is listed, so every run is read from its thread.
        return { threads: [] };
      case "t3_thread_read": {
        const items = stopText ? [{ position: 0, type: "error", title: "Turn failed", text: stopText }] : [];
        return {
          thread: { id: THREAD_ID, status, activeRunId: stopText || finished ? null : "run-1", pendingRequestCount: 0, itemCount: items.length },
          recentRuns: [{ status }],
          items,
          hasMore: false,
        };
      }
      case "t3_pending_request":
        return { requestIds: [] };
      case "t3_worktree_list":
        return { refs: [] };
      case "t3_thread_configure":
        return { threadId: args.threadId, modelSelection: args.modelSelection };
      default:
        return { ok: true };
    }
  }

  return {
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "DELETE") return new Response(null, { status: 204 });
      if (request.method !== "POST") return new Response(null, { status: 405 });
      const body = await request.json<JsonRpcRequest>();
      const headers = { "mcp-session-id": MCP_SESSION };
      if (body.method === "notifications/initialized") return new Response(null, { status: 202, headers });
      if (body.method === "initialize") {
        return Response.json(
          {
            jsonrpc: "2.0",
            id: body.id,
            result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake-t3", version: "1" } },
          },
          { headers },
        );
      }
      const name = body.params?.name ?? "";
      const args = body.params?.arguments ?? {};
      calls.push({ name, arguments: args });
      if (failingTools.has(name)) {
        return Response.json({ jsonrpc: "2.0", id: body.id, error: { code: -32000, message: `${name} failed` } }, { headers });
      }
      const payload = answer(name, args);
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
