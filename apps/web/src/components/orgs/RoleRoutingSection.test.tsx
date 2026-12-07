import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchRoleRouting, saveRoleRouting } from "../../services/role-routing";
import { RoleRoutingSection } from "./RoleRoutingSection";

vi.mock("../../services/role-routing", () => ({
  fetchRoleRouting: vi.fn(),
  saveRoleRouting: vi.fn(),
}));

const SAVED = {
  rules: [{ label: "frontend", roleSlug: "junior-web-developer" }],
  confidenceThreshold: 0.6,
};

describe("RoleRoutingSection (#BIT-236)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchRoleRouting).mockResolvedValue(SAVED);
  });

  it("shows the saved rules and threshold", async () => {
    render(<RoleRoutingSection orgSlug="acme" />);

    expect(await screen.findByLabelText("Label")).toHaveValue("frontend");
    expect(screen.getByLabelText("Confidence threshold")).toHaveValue(0.6);
    expect(screen.getByLabelText("Role")).toHaveValue("junior-web-developer");
  });

  it("saves an edited rule with blank optional fields left out", async () => {
    const user = userEvent.setup();
    vi.mocked(saveRoleRouting).mockResolvedValue(SAVED);
    render(<RoleRoutingSection orgSlug="acme" />);

    await user.click(await screen.findByRole("button", { name: "Add rule" }));
    await user.type(screen.getAllByLabelText("Project ID")[1] as HTMLInputElement, "BIT");
    await user.click(screen.getByRole("button", { name: "Save routing" }));

    expect(saveRoleRouting).toHaveBeenCalledWith("acme", {
      rules: [
        { label: "frontend", roleSlug: "junior-web-developer" },
        { projectId: "BIT", roleSlug: "junior-web-developer" },
      ],
      confidenceThreshold: 0.6,
    });
  });

  it("refuses to save a rule with neither a label nor a project", async () => {
    const user = userEvent.setup();
    render(<RoleRoutingSection orgSlug="acme" />);

    await user.click(await screen.findByRole("button", { name: "Add rule" }));
    await user.click(screen.getByRole("button", { name: "Save routing" }));

    expect(saveRoleRouting).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Rule 2 needs a label, a project, or both.");
  });

  it("refuses an empty threshold", async () => {
    const user = userEvent.setup();
    render(<RoleRoutingSection orgSlug="acme" />);

    const threshold = await screen.findByLabelText("Confidence threshold");
    await user.clear(threshold);
    await user.click(screen.getByRole("button", { name: "Save routing" }));

    expect(saveRoleRouting).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("between 0 and 1");
  });

  it("leaves an out-of-range threshold to the browser's own number validation", async () => {
    const user = userEvent.setup();
    render(<RoleRoutingSection orgSlug="acme" />);

    const threshold = await screen.findByLabelText("Confidence threshold");
    await user.clear(threshold);
    await user.type(threshold, "1.5");
    await user.click(screen.getByRole("button", { name: "Save routing" }));

    expect(threshold).toBeInvalid();
    expect(saveRoleRouting).not.toHaveBeenCalled();
  });
});
