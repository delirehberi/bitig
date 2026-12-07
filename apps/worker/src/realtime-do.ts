import { DurableObject } from "cloudflare:workers";
import type { AgentRun, RealtimeEvent } from "@bitig/core";
import { ACTIVITY_POLL_INTERVAL_MS, RunActivityPoller } from "./t3/activity-poller";
import { readRunActivity } from "./t3/activity-host";
import { saveStuckMilestone } from "./t3/stuck-milestone";

const HTTP_SWITCHING_PROTOCOLS = 101;
const HTTP_UPGRADE_REQUIRED = 426;
const WS_GOING_AWAY = 1001;
const WS_POLICY_VIOLATION = 1008;
const WS_INTERNAL_ERROR = 1011;

/**
 * Coordinates live WebSocket connections for one organisation using the Durable
 * Object WebSocket Hibernation API. The Worker calls `publish` via RPC whenever
 * a storage mutation succeeds, fanning the event out to connected members of
 * that organisation.
 */
export class RealtimeHub extends DurableObject<Env> {
  private readonly activity: RunActivityPoller;
  private activityTimer: ReturnType<typeof setTimeout> | undefined;
  private polling = false;
  private orgId: string | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    this.activity = new RunActivityPoller({
      now: Date.now,
      publish: (event) => {
        this.publish(event);
      },
      alert: async (run, alert, signal) => {
        if (!this.orgId) throw new Error("T3 activity organisation is not registered");
        const milestone = await saveStuckMilestone({ env: this.env, orgId: this.orgId, run, alert, signal });
        if (milestone) this.publish({ type: "run_milestone.saved", milestone });
      },
      read: (run, signal) => {
        if (!this.orgId) throw new Error("T3 activity organisation is not registered");
        return readRunActivity({ env: this.env, orgId: this.orgId, run, signal });
      },
    });
  }

  override fetch(request: Request): Response {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return Response.json(
        { error: "upgrade_required", message: "Expected Upgrade: websocket" },
        { status: HTTP_UPGRADE_REQUIRED },
      );
    }

    const userId = request.headers.get("x-bitig-user-id")?.trim();
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server, userId ? [userId] : undefined);
    for (const event of this.activity.snapshots()) server.send(JSON.stringify(event));
    return new Response(null, { status: HTTP_SWITCHING_PROTOCOLS, webSocket: client });
  }

  /** Broadcasts a mutation event to all active WebSocket connections in this organisation. */
  publish(event: RealtimeEvent, orgId?: string): number {
    if (event.type === "agent_run.updated" && orgId) this.watchRuns([event.run], orgId);
    const payload = JSON.stringify(event);
    let delivered = 0;
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(payload);
        delivered += 1;
      } catch (error) {
        console.warn("realtime websocket send failed, closing socket", { error });
        this.safeClose(ws, WS_GOING_AWAY, "Send failed");
      }
    }
    return delivered;
  }

  watchRuns(runs: readonly AgentRun[], orgId: string): void {
    this.orgId = orgId;
    for (const run of runs) this.activity.track(run);
    this.scheduleActivityPoll(0);
  }

  private scheduleActivityPoll(delay: number): void {
    if (this.activityTimer !== undefined || this.polling || !this.activity.active) return;
    this.activityTimer = setTimeout(() => {
      this.activityTimer = undefined;
      this.ctx.waitUntil(this.pollActivity());
    }, delay);
  }

  private async pollActivity(): Promise<void> {
    this.polling = true;
    try {
      await this.activity.poll();
    } catch (error) {
      console.error("T3 activity poll failed", { orgId: this.orgId, error });
    } finally {
      this.polling = false;
      this.scheduleActivityPoll(ACTIVITY_POLL_INTERVAL_MS);
    }
  }

  /** Closes all active WebSocket connections belonging to a removed or disabled user. */
  disconnectUser(userId: string): number {
    let closed = 0;
    for (const ws of this.ctx.getWebSockets(userId)) {
      this.safeClose(ws, WS_POLICY_VIOLATION, "Membership removed");
      closed += 1;
    }
    return closed;
  }

  override webSocketClose(ws: WebSocket, code: number, reason: string): void {
    this.safeClose(ws, code, reason);
  }

  override webSocketError(ws: WebSocket, error: unknown): void {
    console.warn("realtime websocket error", { error });
    this.safeClose(ws, WS_INTERNAL_ERROR, "WebSocket error");
  }

  private safeClose(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason);
    } catch (error) {
      console.warn("realtime websocket close failed", { error });
    }
  }
}
