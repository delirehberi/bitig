import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { OrgSettingsTabs } from "./OrgSettingsTabs";

function setLocation(search: string) {
  window.history.replaceState(null, "", `/orgs/acme/settings${search}`);
}

describe("OrgSettingsTabs", () => {
  beforeEach(() => {
    setLocation("");
  });

  it("switches tabs and preserves other query parameters", async () => {
    const user = userEvent.setup();
    setLocation("?keep=1");
    render(<OrgSettingsTabs isOwner canManage />);

    await user.click(screen.getByRole("tab", { name: "Roles & Routing" }));

    expect(screen.getByRole("tab", { name: "Roles & Routing" })).toHaveAttribute("aria-selected", "true");
    expect(window.location.search).toBe("?keep=1&tab=roles");
  });

  it("shows only tabs available to a member", () => {
    render(<OrgSettingsTabs isOwner={false} canManage={false} />);

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["General", "Roles & Routing"]);
  });

  it("returns to General when the URL selects a tab unavailable to a member", async () => {
    setLocation("?tab=models");
    render(<OrgSettingsTabs isOwner={false} canManage={false} />);

    await waitFor(() => {
      expect(window.location.search).toBe("?tab=general");
    });
    expect(screen.getByRole("tab", { name: "General" })).toHaveAttribute("aria-selected", "true");
  });
});
