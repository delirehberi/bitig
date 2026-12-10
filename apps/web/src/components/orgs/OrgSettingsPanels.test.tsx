import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OrgSettingsPanels } from "./OrgSettingsPanels";

vi.mock("./roles/RolesSection", () => ({
  RolesSection: () => <section>Roles settings</section>,
}));
vi.mock("./RoleMetricsSection", () => ({
  RoleMetricsSection: () => <section>Role metrics</section>,
}));
vi.mock("./RoleRoutingSection", () => ({
  RoleRoutingSection: () => <section>Role routing</section>,
}));
vi.mock("./RoleTransitionsSection", () => ({
  RoleTransitionsSection: () => <section>Role transitions</section>,
}));

const props = {
  tab: "roles",
  slug: "acme",
  name: "Acme",
  newSlug: "acme",
  canManage: false,
  isOwner: false,
  isActiveOrg: false,
  saving: false,
  exporting: false,
  confirmSlug: "",
  deleting: false,
  onNameChange: vi.fn(),
  onSlugChange: vi.fn(),
  onSave: vi.fn(),
  onExport: vi.fn(),
  onConfirmSlugChange: vi.fn(),
  onDelete: vi.fn(),
};

describe("OrgSettingsPanels permissions", () => {
  it("keeps Roles and Metrics visible to members while hiding owner-only sections", () => {
    render(<OrgSettingsPanels {...props} />);

    expect(screen.getByText("Roles settings")).toBeInTheDocument();
    expect(screen.getByText("Role metrics")).toBeInTheDocument();
    expect(screen.queryByText("Role routing")).not.toBeInTheDocument();
    expect(screen.queryByText("Role transitions")).not.toBeInTheDocument();
  });

  it("shows routing and transitions to owners", () => {
    render(<OrgSettingsPanels {...props} isOwner />);

    expect(screen.getByText("Role routing")).toBeInTheDocument();
    expect(screen.getByText("Role transitions")).toBeInTheDocument();
  });

  it("shows General fields read-only to members", () => {
    render(<OrgSettingsPanels {...props} tab="general" />);

    expect(screen.getByLabelText("Organisation name")).toBeDisabled();
    expect(screen.getByLabelText("URL slug")).toBeDisabled();
    expect(screen.getByText("Only organisation owners can rename or change the URL slug.")).toBeInTheDocument();
  });
});
