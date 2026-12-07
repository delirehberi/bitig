import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsView } from "./SettingsView";
import {
  SETTINGS_HOSTS,
  SETTINGS_HOST_LAPTOP,
  SETTINGS_HOST_SERVER,
  SETTINGS_MAPPINGS,
  SETTINGS_PROJECTS,
  SETTINGS_PROJECT_API,
  SETTINGS_PROJECT_WEB,
  SETTINGS_TEST_TIMESTAMP,
  settingsRequestUrl,
} from "./settings-test-fixtures";

describe("T3 member views and provider health (BIT-152, BIT-301)", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/settings");
  });

  it("shows read-only project hosts for non-owner members and hides host management controls", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>((input) => {
        const url = settingsRequestUrl(input);
        if (url.includes("/api/t3/hosts")) return Promise.resolve(Response.json(SETTINGS_HOSTS));
        if (url.includes("/api/t3/mappings")) return Promise.resolve(Response.json(SETTINGS_MAPPINGS));
        return Promise.resolve(Response.json([]));
      }),
    );

    render(<SettingsView mode="cloudflare" projects={SETTINGS_PROJECTS} role="editor" />);

    expect(await screen.findByText("Project T3 Hosts")).toBeInTheDocument();
    expect(screen.getByText("Read-only (editor)")).toBeInTheDocument();
    const webRow = await screen.findByTestId(`member-project-host-${SETTINGS_PROJECT_WEB.id}`);
    expect(webRow).toHaveTextContent("Bitig Web");
    expect(webRow).toHaveTextContent("~/www/bitig-web");
    expect(webRow).toHaveTextContent("Laptop");

    const apiRow = screen.getByTestId(`member-project-host-${SETTINGS_PROJECT_API.id}`);
    expect(apiRow).toHaveTextContent("Not bound to a T3 host");

    expect(screen.queryByRole("button", { name: /Connect T3/u })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Disconnect/u })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Reauthorise/u })).not.toBeInTheDocument();
    expect(screen.queryByText("Project Mapping")).not.toBeInTheDocument();
  });

  it("shows per-host provider health as read-only for members without Clear buttons (#BIT-301)", async () => {
    const until = new Date(Date.now() + 2 * 3_600_000).toISOString();
    const entries = [
      {
        hostId: SETTINGS_HOST_LAPTOP.id,
        providerInstanceId: "claudeAgent",
        pool: "default",
        status: "limited",
        since: SETTINGS_TEST_TIMESTAMP,
        until,
        untilSource: "parsed",
        reason: "Usage limit reached",
      },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>((input) => {
        const url = settingsRequestUrl(input);
        if (url.includes("/api/t3/hosts")) return Promise.resolve(Response.json(SETTINGS_HOSTS));
        if (url.includes("/api/t3/mappings")) return Promise.resolve(Response.json(SETTINGS_MAPPINGS));
        if (url.includes("/api/t3/provider-health")) return Promise.resolve(Response.json({ entries }));
        return Promise.resolve(Response.json([]));
      }),
    );

    render(<SettingsView mode="cloudflare" projects={SETTINGS_PROJECTS} role="editor" />);

    const healthSection = await screen.findByTestId("t3-provider-health-section");
    expect(healthSection).toHaveTextContent("Provider Health");
    const entry = await screen.findByTestId(`provider-health-entry-${SETTINGS_HOST_LAPTOP.id}-claudeAgent`);
    expect(entry).toHaveTextContent("Claude");
    expect(entry).toHaveTextContent("Limited until");
    expect(entry).toHaveTextContent("Usage limit reached");
    expect(screen.queryByRole("button", { name: /Clear/u })).not.toBeInTheDocument();
  });

  it("lets owners clear a per-host provider health entry (#BIT-301)", async () => {
    const until = new Date(Date.now() + 2 * 3_600_000).toISOString();
    const entries = [
      {
        hostId: SETTINGS_HOST_LAPTOP.id,
        providerInstanceId: "claudeAgent",
        pool: "default",
        status: "limited",
        since: SETTINGS_TEST_TIMESTAMP,
        until,
        untilSource: "parsed",
        reason: "Recorded in error",
      },
      {
        hostId: SETTINGS_HOST_SERVER.id,
        providerInstanceId: "codex",
        pool: "default",
        status: "degraded",
        since: SETTINGS_TEST_TIMESTAMP,
        until,
        untilSource: "default",
        reason: "503 upstream",
      },
    ];
    const fetchMock = vi.fn<typeof fetch>((input, init) => {
      const url = settingsRequestUrl(input);
      if (init?.method === "DELETE" && url.includes("/provider-health/"))
        return Promise.resolve(Response.json({ cleared: true }));
      if (url.includes("/api/t3/hosts")) return Promise.resolve(Response.json(SETTINGS_HOSTS));
      if (url.includes("/api/t3/mappings")) return Promise.resolve(Response.json(SETTINGS_MAPPINGS));
      if (url.includes("/api/t3/provider-health")) return Promise.resolve(Response.json({ entries }));
      return Promise.resolve(Response.json([]));
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    render(<SettingsView mode="cloudflare" projects={SETTINGS_PROJECTS} role="owner" />);

    const claudeEntry = await screen.findByTestId(`provider-health-entry-${SETTINGS_HOST_LAPTOP.id}-claudeAgent`);
    expect(claudeEntry).toHaveTextContent("Claude");
    expect(screen.getByTestId(`provider-health-entry-${SETTINGS_HOST_SERVER.id}-codex`)).toHaveTextContent(
      "Degraded until",
    );

    await user.click(screen.getByRole("button", { name: "Clear Claude health on Laptop" }));

    await waitFor(() => {
      expect(
        screen.queryByTestId(`provider-health-entry-${SETTINGS_HOST_LAPTOP.id}-claudeAgent`),
      ).not.toBeInTheDocument();
    });
    const deleteCall = fetchMock.mock.calls.find(
      ([u, init]) =>
        settingsRequestUrl(u).includes(`/api/t3/hosts/${SETTINGS_HOST_LAPTOP.id}/provider-health/claudeAgent`) &&
        init?.method === "DELETE",
    );
    expect(deleteCall).toBeDefined();
    expect(screen.getByTestId(`provider-health-entry-${SETTINGS_HOST_SERVER.id}-codex`)).toBeInTheDocument();
  });
});
