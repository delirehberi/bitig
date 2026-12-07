import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelLevelGrid } from "@bitig/core";
import { fetchModelLevelGrid, saveModelLevelGrid, suggestModelLevels } from "../../../services/model-levels";
import { fetchT3Hosts } from "../../../services/t3";
import { ModelLevelsSection } from "./ModelLevelsSection";

vi.mock("../../../services/model-levels", () => ({
  fetchModelLevelGrid: vi.fn(),
  saveModelLevelGrid: vi.fn(),
  suggestModelLevels: vi.fn(),
}));

vi.mock("../../../services/t3", () => ({
  fetchT3Hosts: vi.fn(),
}));

const GRID: ModelLevelGrid = {
  hostId: "a",
  levels: [
    { key: "cheap", label: "Cheap", description: "Small edits", order: 0 },
    { key: "strong", label: "Strong", description: "Hard work", order: 1 },
  ],
  entries: [
    {
      providerInstanceId: "claudeAgent",
      model: "claude-opus",
      options: null,
      levelKey: "strong",
      rank: 0,
      status: "confirmed",
      source: "manual",
      inherited: false,
    },
    {
      providerInstanceId: "codex",
      model: "gpt-mini",
      options: null,
      levelKey: "cheap",
      rank: 0,
      status: "suggested",
      source: "rule",
      inherited: false,
    },
  ],
  catalog: [
    { providerInstanceId: "claudeAgent", model: "claude-opus", label: "Claude Opus" },
    { providerInstanceId: "codex", model: "gpt-mini", label: "GPT Mini" },
    { providerInstanceId: "codex", model: "gpt-sol", label: "GPT Sol" },
  ],
  providers: [
    { providerInstanceId: "claudeAgent", family: "claude" },
    { providerInstanceId: "codex", family: "openai" },
  ],
  providerOrder: ["claudeAgent", "codex"],
  routerEnabled: true,
};

function host(id: string) {
  return {
    id,
    label: `Host ${id}`,
    kind: "user" as const,
    projectsRoot: "~/www",
    connected: true as const,
    mcpUrl: "https://t3.example.test/mcp",
    issuer: "https://t3.example.test",
    connectedAt: "2026-11-01T00:00:00.000Z",
    expiresAt: "2026-12-31T00:00:00.000Z",
    expiresInDays: 28,
    expiringSoon: false,
    expired: false,
  };
}

describe("ModelLevelsSection (BIT-296)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchT3Hosts).mockResolvedValue([host("a")]);
    vi.mocked(fetchModelLevelGrid).mockResolvedValue(GRID);
    vi.mocked(saveModelLevelGrid).mockResolvedValue(GRID);
  });

  it("opens the first host, then saves confirms, rejects, placements and the provider order", async () => {
    const user = userEvent.setup();
    render(<ModelLevelsSection orgSlug="acme" isActiveOrg />);

    const cheapCodex = await screen.findByTestId("model-level-cell-cheap-codex");
    expect(fetchModelLevelGrid).toHaveBeenLastCalledWith("acme", "a", expect.any(AbortSignal));
    expect(within(cheapCodex).getByText("Suggested")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save model levels" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Confirm GPT Mini (codex)" }));
    await user.click(screen.getByRole("button", { name: "Reject Claude Opus (claudeAgent)" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Level for GPT Sol (codex)" }), "strong");
    await user.click(screen.getByRole("button", { name: "Move codex earlier" }));
    expect(screen.getByRole("button", { name: /Suggest levels/ })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Save model levels" }));

    expect(saveModelLevelGrid).toHaveBeenCalledWith("acme", {
      hostId: "a",
      providerOrder: ["codex", "claudeAgent"],
      entries: [
        { providerInstanceId: "codex", model: "gpt-mini", levelKey: "cheap", status: "confirmed" },
        { providerInstanceId: "codex", model: "gpt-sol", levelKey: "strong", status: "confirmed" },
        { providerInstanceId: "claudeAgent", model: "claude-opus", levelKey: "strong", status: "rejected" },
      ],
    });
    expect(await screen.findByText("Model levels saved.")).toBeInTheDocument();
  });

  it("reports what a suggestion run added and what still needs a level", async () => {
    const user = userEvent.setup();
    vi.mocked(suggestModelLevels).mockResolvedValue({
      grid: GRID,
      added: { rule: 2, router: 0 },
      unplaced: ["codex/gpt-sol"],
      routerFailure: "router_disabled",
    });
    render(<ModelLevelsSection orgSlug="acme" isActiveOrg />);

    await user.click(await screen.findByRole("button", { name: /Suggest levels/ }));

    expect(suggestModelLevels).toHaveBeenCalledWith("acme", "a");
    expect(await screen.findByRole("status")).toHaveTextContent(
      "2 new suggestion(s): 2 by rule, 0 by the AI router. 1 model(s) still need a level (the AI router is off).",
    );
  });

  it("switches to the org-wide default scope without a provider order", async () => {
    const user = userEvent.setup();
    vi.mocked(fetchModelLevelGrid).mockImplementation((_org, hostId) =>
      Promise.resolve(hostId ? GRID : { ...GRID, hostId: null, providerOrder: [] }),
    );
    render(<ModelLevelsSection orgSlug="acme" isActiveOrg />);
    await screen.findByRole("group", { name: "Provider order" });

    await user.selectOptions(screen.getByRole("combobox", { name: "Scope" }), "");

    await screen.findByTestId("model-level-cell-cheap-codex");
    expect(fetchModelLevelGrid).toHaveBeenLastCalledWith("acme", null, expect.any(AbortSignal));
    expect(screen.queryByRole("group", { name: "Provider order" })).not.toBeInTheDocument();
  });

  it("does not load another organisation's hosts", () => {
    render(<ModelLevelsSection orgSlug="other" isActiveOrg={false} />);

    expect(screen.getByText(/Switch to this organisation/)).toBeInTheDocument();
    expect(fetchT3Hosts).not.toHaveBeenCalled();
    expect(fetchModelLevelGrid).not.toHaveBeenCalled();
  });
});
