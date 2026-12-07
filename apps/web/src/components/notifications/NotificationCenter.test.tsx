import type { Notification } from "@bitig/core";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchRealtimeEvent } from "../../hooks/useRealtime";
import { announcePopupShown } from "../../services/popup-events";
import { NotificationCenter } from "./NotificationCenter";

function entry(number: number, overrides: Partial<Notification> = {}): Notification {
  const suffix = String(number).padStart(12, "0");
  return {
    id: `01940000-0000-7000-8000-${suffix}`,
    kind: "needs_human",
    taskId: `01940000-0000-7000-9000-${suffix}`,
    taskRef: `BIT-${String(number)}`,
    taskTitle: `Task ${String(number)}`,
    body: "Which colour?",
    createdAt: "2026-03-01T00:00:00.000Z",
    readAt: null,
    ...overrides,
  };
}

let server: Notification[];
let posted: string[];

function answer(path: string, init?: RequestInit): Promise<Response> {
  if (init?.method === "POST") {
    posted.push(path);
    return Promise.resolve(new Response(null, { status: 204 }));
  }
  const unreadCount = server.filter((item) => item.readAt === null).length;
  return Promise.resolve(Response.json({ items: server, unreadCount, nextBefore: null }));
}

async function arrive(...items: Notification[]) {
  server = [...items.reverse(), ...server];
  await act(async () => {
    dispatchRealtimeEvent({ type: "notifications.changed" });
    await Promise.resolve();
  });
}

describe("NotificationCenter", () => {
  beforeEach(() => {
    server = [entry(1)];
    posted = [];
    vi.stubGlobal("fetch", vi.fn(answer));
    window.history.replaceState(null, "", "/projects");
  });

  it("opens the task and marks the notification read", async () => {
    render(<NotificationCenter />);
    await userEvent.click(await screen.findByRole("button", { name: "Notifications, 1 unread" }));
    await userEvent.click(screen.getByRole("button", { name: /BIT-1 · Task 1/ }));

    expect(window.location.search).toBe("?task=BIT-1");
    expect(posted).toEqual([`/api/notifications/${entry(1).id}/read`]);
    expect(screen.getByRole("button", { name: "Notifications" })).toBeInTheDocument();
  });

  it("marks everything read", async () => {
    server = [entry(2), entry(1)];
    render(<NotificationCenter />);
    await userEvent.click(await screen.findByRole("button", { name: "Notifications, 2 unread" }));
    await userEvent.click(screen.getByRole("button", { name: "Mark all read" }));

    expect(posted).toEqual(["/api/notifications/read-all"]);
    expect(screen.getByRole("button", { name: "Notifications" })).toBeInTheDocument();
  });

  it("toasts only what arrives after loading, and sums up several", async () => {
    render(<NotificationCenter />);
    await screen.findByRole("button", { name: "Notifications, 1 unread" });
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    await arrive(entry(2));
    expect(await screen.findByRole("button", { name: /Needs your input.*BIT-2/ })).toBeInTheDocument();

    await arrive(entry(3), entry(4));
    expect(await screen.findByRole("button", { name: /3 new notifications/ })).toBeInTheDocument();
  });

  it("does not repeat a browser popup as a toast", async () => {
    render(<NotificationCenter />);
    await screen.findByRole("button", { name: "Notifications, 1 unread" });
    act(() => {
      announcePopupShown("BIT-2", "needsHuman");
    });
    await arrive(entry(2));

    expect(await screen.findByRole("button", { name: "Notifications, 2 unread" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("reports a failed load and retries", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 500 }))
        .mockImplementation(answer),
    );
    render(<NotificationCenter />);
    await userEvent.click(screen.getByRole("button", { name: "Notifications" }));
    await userEvent.click(await screen.findByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("button", { name: /BIT-1 · Task 1/ })).toBeInTheDocument();
  });
});
