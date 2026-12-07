import { useEffect, useLayoutEffect, useRef } from "react";
import { RealtimeEventSchema, type RealtimeEvent } from "@bitig/core";

const REALTIME_DOM_EVENT = "bitig:realtime";
const REALTIME_PATH = "/api/realtime";
const PING_MESSAGE = "ping";
const PONG_MESSAGE = "pong";
const PING_INTERVAL_MS = 30_000;
const INITIAL_RECONNECT_MS = 1_000;
const MAX_RECONNECT_MS = 30_000;
const BACKOFF_MULTIPLIER = 2;

export function dispatchRealtimeEvent(event: RealtimeEvent): void {
  window.dispatchEvent(new CustomEvent<RealtimeEvent>(REALTIME_DOM_EVENT, { detail: event }));
}

function realtimeSocketUrl(orgId?: string): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const suffix = orgId ? `?orgId=${encodeURIComponent(orgId)}` : "";
  return `${protocol}//${window.location.host}${REALTIME_PATH}${suffix}`;
}

interface RealtimeSession {
  disposed: boolean;
  socket: WebSocket | null;
  pingTimer: ReturnType<typeof setInterval> | null;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  reconnectDelay: number;
  hasConnectedOnce: boolean;
  readonly orgId?: string | undefined;
}

function clearPingTimer(session: RealtimeSession): void {
  if (session.pingTimer !== null) {
    clearInterval(session.pingTimer);
    session.pingTimer = null;
  }
}

function clearAllTimers(session: RealtimeSession): void {
  clearPingTimer(session);
  if (session.reconnectTimer !== null) {
    clearTimeout(session.reconnectTimer);
    session.reconnectTimer = null;
  }
}

function handleSocketMessage(session: RealtimeSession, message: MessageEvent<unknown>): void {
  if (session.disposed || typeof message.data !== "string" || message.data === PONG_MESSAGE) {
    return;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(message.data);
  } catch (error) {
    console.warn("ignoring malformed realtime message", error);
    return;
  }
  const parsed = RealtimeEventSchema.safeParse(raw);
  if (parsed.success) {
    dispatchRealtimeEvent(parsed.data);
  }
}

function attachSocketListeners(socket: WebSocket, session: RealtimeSession, scheduleReconnect: () => void): void {
  socket.addEventListener("open", () => {
    if (session.disposed) return;
    const isReconnect = session.hasConnectedOnce;
    session.hasConnectedOnce = true;
    session.reconnectDelay = INITIAL_RECONNECT_MS;
    if (isReconnect) dispatchRealtimeEvent({ type: "sync" });
    session.pingTimer = setInterval(() => {
      if (session.socket?.readyState === WebSocket.OPEN) {
        session.socket.send(PING_MESSAGE);
      }
    }, PING_INTERVAL_MS);
  });
  socket.addEventListener("message", (message) => {
    handleSocketMessage(session, message);
  });
  socket.addEventListener("close", () => {
    clearPingTimer(session);
    if (!session.disposed) scheduleReconnect();
  });
}

function startRealtimeSession(orgId?: string): () => void {
  const session: RealtimeSession = {
    disposed: false,
    socket: null,
    pingTimer: null,
    reconnectTimer: null,
    reconnectDelay: INITIAL_RECONNECT_MS,
    hasConnectedOnce: false,
    orgId,
  };

  function scheduleReconnect() {
    if (session.disposed || session.reconnectTimer !== null) return;
    const delay = session.reconnectDelay;
    session.reconnectDelay = Math.min(MAX_RECONNECT_MS, session.reconnectDelay * BACKOFF_MULTIPLIER);
    session.reconnectTimer = setTimeout(() => {
      session.reconnectTimer = null;
      connect();
    }, delay);
  }

  function connect() {
    if (session.disposed) return;
    try {
      session.socket = new WebSocket(realtimeSocketUrl(session.orgId));
    } catch (error) {
      console.warn("failed to open realtime websocket", error);
      scheduleReconnect();
      return;
    }
    attachSocketListeners(session.socket, session, scheduleReconnect);
  }

  connect();
  return () => {
    session.disposed = true;
    clearAllTimers(session);
    if (session.socket !== null) {
      try {
        session.socket.close();
      } catch (error) {
        console.warn("failed to close realtime websocket", error);
      }
    }
  };
}

/**
 * Maintains the workspace WebSocket connection to `/api/realtime` when `enabled`
 * is true (`cloudflare` mode), dispatching validated `RealtimeEvent` payloads.
 */
export function useRealtime(enabled: boolean, orgId?: string): void {
  useEffect(() => {
    if (!enabled || typeof WebSocket === "undefined") return;
    return startRealtimeSession(orgId);
  }, [enabled, orgId]);
}

/** Subscribes a hook to incoming `RealtimeEvent` payloads. */
export function useRealtimeEvent(onEvent: (event: RealtimeEvent) => void): void {
  const handlerRef = useRef(onEvent);
  // A layout effect, not a passive one: an event dispatched between a commit and the passive-effect
  // flush would otherwise reach the previous render's handler and see stale state (e.g. a list that
  // has just loaded still looking like null), so the event would be dropped.
  useLayoutEffect(() => {
    handlerRef.current = onEvent;
  });

  useEffect(() => {
    function handleEvent(e: Event) {
      const custom = e as CustomEvent<RealtimeEvent>;
      handlerRef.current(custom.detail);
    }
    window.addEventListener(REALTIME_DOM_EVENT, handleEvent);
    return () => {
      window.removeEventListener(REALTIME_DOM_EVENT, handleEvent);
    };
  }, []);
}
