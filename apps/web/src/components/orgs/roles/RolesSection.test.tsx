import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OrgRoleView } from "@bitig/core";
import { fetchOrgRoles, runOrgRoleAction, updateOrgRole } from "../../../services/org-roles";
import { RolesSection } from "./RolesSection";

vi.mock("../../../services/org-roles", () => ({
  fetchOrgRoles: vi.fn(),
  updateOrgRole: vi.fn(),
  runOrgRoleAction: vi.fn(),
}));

const REVIEWER: OrgRoleView = {
  templateId: "01a30000-0000-7000-8000-000000000003",
  slug: "code-reviewer",
  templateVersion: 2,
  forkedFromVersion: 1,
  customized: true,
  updateAvailable: true,
  overriddenFields: ["systemPrompt"],
  autonomy: "supervised",
  budgetTokens: null,
  content: {
    name: "Code Reviewer",
    description: "Reviews changes.",
    systemPrompt: "Review strictly.",
    capabilities: ["code-review"],
    toolAllowlist: ["get_task"],
    defaultRunProfile: "strong",
    handoffTargets: ["junior-web-developer"],
  },
  updateChanges: [
    { field: "systemPrompt", from: "Review carefully.", to: "Review with tests.", overridden: true },
    { field: "capabilities", from: ["code-review"], to: ["code-review", "test-coverage"], overridden: false },
  ],
};

describe("RolesSection", () => {
  beforeEach(() => {
    vi.mocked(fetchOrgRoles).mockResolvedValue({ roles: [REVIEWER] });
  });

  it("shows the update with its field changes and whether each one is kept", async () => {
    render(<RolesSection orgSlug="acme" canEdit />);

    expect(await screen.findByText(/update available \(v1 → v2\)/)).toBeTruthy();
    expect(screen.getByText(/Your value is kept/)).toBeTruthy();
    expect(screen.getByText(/Already applied/)).toBeTruthy();
  });

  it("saves only the changed field as an override", async () => {
    const updated: OrgRoleView = { ...REVIEWER, customized: true, updateChanges: [], updateAvailable: false };
    vi.mocked(updateOrgRole).mockResolvedValue({ role: updated });
    render(<RolesSection orgSlug="acme" canEdit />);
    const form = await screen.findByRole("form", { name: "Code Reviewer settings" });

    const prompt = within(form).getByLabelText("System prompt");
    await userEvent.clear(prompt);
    await userEvent.type(prompt, "Review with tests.");
    await userEvent.click(within(form).getByRole("button", { name: "Save role" }));

    await waitFor(() => {
      expect(updateOrgRole).toHaveBeenCalledWith("acme", "code-reviewer", { systemPrompt: "Review with tests." });
    });
  });

  it("runs the merge action for an owner", async () => {
    vi.mocked(runOrgRoleAction).mockResolvedValue({
      role: { ...REVIEWER, updateAvailable: false, forkedFromVersion: 2 },
    });
    render(<RolesSection orgSlug="acme" canEdit />);
    await userEvent.click(await screen.findByRole("button", { name: "Merge update" }));

    await waitFor(() => {
      expect(runOrgRoleAction).toHaveBeenCalledWith("acme", "code-reviewer", "merge");
    });
  });

  it("hides editing from members", async () => {
    render(<RolesSection orgSlug="acme" canEdit={false} />);
    await screen.findByText(/update available/);
    expect(screen.queryByRole("button", { name: "Merge update" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save role" })).toBeNull();
  });
});
