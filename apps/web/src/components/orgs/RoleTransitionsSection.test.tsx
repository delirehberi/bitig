import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchRoleTransitions, saveRoleTransitions } from "../../services/role-transitions";
import { RoleTransitionsSection } from "./RoleTransitionsSection";

vi.mock("../../services/role-transitions", () => ({
  fetchRoleTransitions: vi.fn(),
  saveRoleTransitions: vi.fn(),
}));

describe("RoleTransitionsSection (#BIT-238)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchRoleTransitions).mockResolvedValue({ automatic: false, maxHops: 10 });
  });

  it("saves the switch and the hop limit, and refuses an invalid limit", async () => {
    const user = userEvent.setup();
    vi.mocked(saveRoleTransitions).mockResolvedValue({ automatic: true, maxHops: 4 });
    render(<RoleTransitionsSection orgSlug="acme" />);
    const maxHops = await screen.findByLabelText("Max hops per task");

    await user.clear(maxHops);
    await user.click(screen.getByRole("button", { name: "Save transitions" }));
    expect(screen.getByRole("alert")).toHaveTextContent("whole number");
    expect(saveRoleTransitions).not.toHaveBeenCalled();

    await user.type(maxHops, "4");
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Save transitions" }));
    expect(saveRoleTransitions).toHaveBeenCalledWith("acme", { automatic: true, maxHops: 4 });
  });
});
