import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Rail } from "./Rail";

vi.mock("../auth/useAuth", () => ({
  useAuth: () => ({ currentOrg: null, isAdmin: false, profile: null }),
}));
vi.mock("../hooks/useBuildInfo", () => ({
  useBuildInfo: () => ({ kind: "loading" }),
}));

describe("Rail docs link (BIT-413)", () => {
  it("links signed-in users straight to the docs index", () => {
    render(<Rail activeTab={undefined} />);
    expect(screen.getByRole("link", { name: "Docs" })).toHaveAttribute("href", "/docs");
  });
});
