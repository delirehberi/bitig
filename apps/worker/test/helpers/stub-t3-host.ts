/** A stateful fake T3 MCP host: threads can be launched, messaged, interrupted, failed and finished. */

export const HOST_ORIGIN = "https://t3-host.example.test";

interface StubT3Thread {
  threadId: string;
  projectId: string;
  link: string;
  status: "running" | "completed" | "failed";
  activeRunId: string | null;
  pendingRequestCount: number;
  recentRunStatus: "running" | "completed" | "failed";
  launchArgs: Record<string, unknown>;
  messages: string[];
}

export interface StubT3Host {
  threads: Map<string, StubT3Thread>;
  launches: StubT3Thread[];
  sends: { threadId: string; message: string }[];
  interrupts: string[];
  failThread: (threadId: string) => void;
  finishThread: (threadId: string) => void;
  fetchFn: typeof fetch;
}

interface HostState {
  readonly threads: Map<string, StubT3Thread>;
  readonly launches: StubT3Thread[];
  readonly sends: { threadId: string; message: string }[];
  readonly interrupts: string[];
}

type ToolHandler = (state: HostState, args: Record<string, unknown>) => unknown;

const CAPABILITIES = {
  providers: [
    {
      providerInstanceId: "prov-a",
      driverKind: "codex",
      displayName: "Stub Provider",
      canRunChildTask: true,
      models: [
        { id: "model-cheap", label: "Cheap Model" },
        { id: "model-standard", label: "Standard Model" },
        { id: "model-strong", label: "Strong Model" },
      ],
    },
  ],
};

function textArg(args: Record<string, unknown>, key: string, fallback = ""): string {
  const value = args[key];
  return typeof value === "string" ? value : fallback;
}

function launchThread(state: HostState, args: Record<string, unknown>): unknown {
  const sequence = state.launches.length + 1;
  const threadId = `t3-thread-${String(sequence)}`;
  const created: StubT3Thread = {
    threadId,
    projectId: textArg(args, "projectId", "unknown-project"),
    link: `${HOST_ORIGIN}/threads/${threadId}`,
    status: "running",
    activeRunId: `active-run-${String(sequence)}`,
    pendingRequestCount: 0,
    recentRunStatus: "running",
    launchArgs: args,
    messages: [],
  };
  state.threads.set(threadId, created);
  state.launches.push(created);
  return { threadId, link: created.link };
}

function listThreads(state: HostState): unknown {
  return {
    threads: [...state.threads.values()].map((thread) => ({
      threadId: thread.threadId,
      projectId: thread.projectId,
      link: thread.link,
      status: thread.status,
      activeRunId: thread.activeRunId,
      pendingRequestCount: thread.pendingRequestCount,
    })),
  };
}

/** A thread the host never launched reads as already completed. */
function threadSummary(id: string, thread: StubT3Thread | undefined) {
  if (!thread) return { id, status: "completed", pendingRequestCount: 0, activeRunId: null, itemCount: 0 };
  const { status, pendingRequestCount, activeRunId, messages } = thread;
  return { id, status, pendingRequestCount, activeRunId, itemCount: messages.length };
}

function readThread(state: HostState, args: Record<string, unknown>): unknown {
  const id = textArg(args, "threadId");
  const thread = state.threads.get(id);
  return {
    thread: threadSummary(id, thread),
    recentRuns: [{ status: thread?.recentRunStatus ?? "completed" }],
    items: [],
    nextPosition: null,
    hasMore: false,
  };
}

function sendMessage(state: HostState, args: Record<string, unknown>): unknown {
  const threadId = textArg(args, "threadId");
  const message = textArg(args, "message");
  state.sends.push({ threadId, message });
  const thread = state.threads.get(threadId);
  if (thread) {
    thread.messages.push(message);
    thread.status = "running";
    thread.activeRunId = `resumed-run-${String(state.sends.length)}`;
    thread.recentRunStatus = "running";
  }
  return { ok: true };
}

function interruptThread(state: HostState, args: Record<string, unknown>): unknown {
  const threadId = textArg(args, "threadId");
  state.interrupts.push(threadId);
  const thread = state.threads.get(threadId);
  if (thread) {
    thread.status = "completed";
    thread.activeRunId = null;
  }
  return { ok: true };
}

const TOOL_HANDLERS: Record<string, ToolHandler> = {
  orchestrator_capabilities: () => CAPABILITIES,
  t3_thread_launch: launchThread,
  t3_thread_list: listThreads,
  t3_thread_read: readThread,
  t3_thread_send: sendMessage,
  t3_thread_interrupt: interruptThread,
};

interface RpcRequest {
  id?: number | string;
  method: string;
  params?: { name?: string; arguments?: Record<string, unknown> };
}

function rpcResponse(state: HostState, body: RpcRequest): Response {
  const headers = { "mcp-session-id": "e2e-t3-session" };
  if (body.method === "notifications/initialized") return new Response(null, { status: 202, headers });
  const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: body.id, result }, { headers });
  if (body.method === "initialize") {
    const serverInfo = { name: "stub-t3-host", version: "1.0.0" };
    return reply({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo });
  }
  const handler = TOOL_HANDLERS[body.params?.name ?? ""];
  const payload = handler ? handler(state, body.params?.arguments ?? {}) : { ok: true };
  return reply({ content: [{ type: "text", text: JSON.stringify(payload) }] });
}

function endThread(state: HostState, threadId: string, status: "completed" | "failed"): void {
  const thread = state.threads.get(threadId);
  if (!thread) throw new Error(`Unknown stub thread ${threadId}`);
  thread.status = status;
  thread.activeRunId = null;
  thread.recentRunStatus = status;
}

export function createStubT3Host(): StubT3Host {
  const state: HostState = { threads: new Map(), launches: [], sends: [], interrupts: [] };
  const fetchFn: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (!request.url.startsWith(HOST_ORIGIN)) return new Response("Not Found", { status: 404 });
    if (request.method === "DELETE") return new Response(null, { status: 204 });
    if (request.method !== "POST") return new Response(null, { status: 405 });
    return rpcResponse(state, await request.json<RpcRequest>());
  };
  return {
    ...state,
    failThread: (threadId) => {
      endThread(state, threadId, "failed");
    },
    finishThread: (threadId) => {
      endThread(state, threadId, "completed");
    },
    fetchFn,
  };
}
