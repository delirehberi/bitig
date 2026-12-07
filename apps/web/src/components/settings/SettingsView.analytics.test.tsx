import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { trackEvent } from "../../services/analytics";
import { SettingsView } from "./SettingsView";

vi.mock("../../services/analytics", () => ({ trackEvent: vi.fn() }));

function trackedEvents(name: string): unknown[][] {
  return vi.mocked(trackEvent).mock.calls.filter(([eventName]) => eventName === name);
}

describe("T3 host callback analytics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>((input) => {
        const url = input instanceof Request ? input.url : input.toString();
        if (url.includes("/api/t3/connection")) return Promise.resolve(Response.json({ connected: false }));
        return Promise.resolve(Response.json([]));
      }),
    );
  });

  it("tracks host_connected once and strips the callback params so a refresh does not repeat it", async () => {
    window.history.replaceState(null, "", "/settings?t3=connected&t3_action=new&t3_kind=user");
    const first = render(<SettingsView mode="cloudflare" projects={[]} />);
    await waitFor(() => {
      expect(trackEvent).toHaveBeenCalledWith("host_connected", { host_kind: "user", action: "new" });
    });
    expect(window.location.search).toBe("");
    first.unmount();

    render(<SettingsView mode="cloudflare" projects={[]} />);
    expect(trackedEvents("host_connected")).toHaveLength(1);
  });

  it("tracks a callback failure with its stage only, never the raw reason", async () => {
    window.history.replaceState(null, "", "/settings?t3=error&reason=https%3A%2F%2Fsecret.example.com%2Fmcp");
    render(<SettingsView mode="cloudflare" projects={[]} />);
    await waitFor(() => {
      expect(trackEvent).toHaveBeenCalledWith("host_connect_failed", { stage: "callback" });
    });
    expect(JSON.stringify(vi.mocked(trackEvent).mock.calls)).not.toContain("secret.example.com");
    expect(window.location.search).toBe("");
  });
});
