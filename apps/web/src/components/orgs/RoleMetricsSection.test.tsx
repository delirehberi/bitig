import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchRoleMetrics, type RoleVersionMetrics } from "../../services/role-metrics";
import { RoleMetricsSection } from "./RoleMetricsSection";

vi.mock("../../services/role-metrics", () => ({
  fetchRoleMetrics: vi.fn(),
}));

const ROW: RoleVersionMetrics = {
  roleId: "role-dev",
  slug: "junior-web-developer",
  roleTemplateVersion: 2,
  runs: 4,
  bounces: 1,
  bounceRate: 0.25,
  avgElapsedMs: 95_000,
};

describe("RoleMetricsSection (#BIT-241)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows bounce rate and average time per role version", async () => {
    vi.mocked(fetchRoleMetrics).mockResolvedValue({ roles: [ROW] });
    render(<RoleMetricsSection orgSlug="acme" />);

    const row = (await screen.findByText("junior-web-developer")).closest("tr");
    expect(row).not.toBeNull();
    const cells = within(row as HTMLElement)
      .getAllByRole("cell")
      .map((cell) => cell.textContent);
    expect(cells).toEqual(["junior-web-developer", "v2", "4", "25% (1)", "1m 35s"]);
    expect(fetchRoleMetrics).toHaveBeenCalledWith("acme", undefined, expect.any(AbortSignal));
  });

  it("filters by task label and says when nothing matches", async () => {
    const user = userEvent.setup();
    vi.mocked(fetchRoleMetrics)
      .mockResolvedValueOnce({ roles: [ROW] })
      .mockResolvedValueOnce({ roles: [] });
    render(<RoleMetricsSection orgSlug="acme" />);
    await screen.findByText("junior-web-developer");

    await user.type(screen.getByLabelText("Task label"), "  frontend ");
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(await screen.findByText(/No finished role runs yet for label “frontend”/)).toBeInTheDocument();
    expect(fetchRoleMetrics).toHaveBeenLastCalledWith("acme", "frontend", expect.any(AbortSignal));
  });

  it("reports a failed load", async () => {
    vi.mocked(fetchRoleMetrics).mockRejectedValue(new Error("Could not load role metrics"));
    render(<RoleMetricsSection orgSlug="acme" />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load role metrics");
  });
});
