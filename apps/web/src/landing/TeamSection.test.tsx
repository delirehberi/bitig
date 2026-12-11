import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LandingPage } from "./LandingPage";
import { TEAM_FEATURES, TEAM_ROLES, TEAM_SECTION } from "./team-content";

describe("landing AI teams section", () => {
  it("is linked from the header and shows the team flow diagram", () => {
    render(<LandingPage />);

    const nav = screen.getByRole("navigation", { name: "Landing" });
    expect(within(nav).getByRole("link", { name: "AI teams" })).toHaveAttribute("href", "#teams");

    const section = screen.getByRole("region", { name: TEAM_SECTION.title });
    expect(section).toHaveAttribute("id", "teams");

    const diagram = within(section).getByRole("figure", { name: "How a task moves through your AI team" });
    expect(within(diagram).getByText("AI router")).toBeInTheDocument();
    expect(within(diagram).getByText(/Shared project memory/)).toBeInTheDocument();
    const roles = within(diagram).getByRole("list", { name: "Roles" });
    expect(within(roles).getAllByRole("listitem")).toHaveLength(TEAM_ROLES.length);
  });

  it("lists the roles, router, autonomy, memory and approval features", () => {
    render(<LandingPage />);

    const section = screen.getByRole("region", { name: TEAM_SECTION.title });
    for (const { title } of TEAM_FEATURES) {
      expect(within(section).getByRole("heading", { level: 3, name: title })).toBeInTheDocument();
    }
  });
});
