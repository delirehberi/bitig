import type { Project, T3ConnectionStatus } from "@bitig/core";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchT3Connection,
  fetchT3Hosts,
  fetchT3ProjectMappings,
} from "../../services/t3";
import { ProjectT3Panel } from "./ProjectT3Panel";

vi.mock("../../services/t3", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    T3ApiError: actual.T3ApiError,
    fetchT3Connection: vi.fn(),
    fetchT3Hosts: vi.fn(),
    fetchT3ProjectMappings: vi.fn(),
  };
});

const TIMESTAMP = "2026-11-03T10:00:00.000Z";

const PROJECT: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Bitig",
  description: "",
  kind: "hobby",
  key: "BIT",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

const CONNECTED: T3ConnectionStatus = { connected: true, expired: false };

describe("ProjectT3Panel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchT3Hosts).mockResolvedValue([]);
  });

  it("points to Settings when T3 is not connected and omits the removed Message T3 composer (BIT-348)", async () => {
    vi.mocked(fetchT3Connection).mockResolvedValue({ connected: false });
    vi.mocked(fetchT3ProjectMappings).mockResolvedValue([]);
    render(<ProjectT3Panel project={PROJECT} />);

    expect(screen.getByRole("heading", { name: "T3 host" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Message T3 (no task)" })).not.toBeInTheDocument();
    expect(await screen.findByText(/connect a t3 code host in settings/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Settings" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send to T3" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/message for bitig in t3/i)).not.toBeInTheDocument();
  });

  it("points to Settings when the project is not mapped", async () => {
    vi.mocked(fetchT3Connection).mockResolvedValue(CONNECTED);
    vi.mocked(fetchT3ProjectMappings).mockResolvedValue([]);
    render(<ProjectT3Panel project={PROJECT} />);

    expect(await screen.findByText(/map project "bitig" to a t3 project/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Settings" })).toBeInTheDocument();
  });

  it("shows read-only bound host info for non-owner members and hides host management controls and composer (BIT-152, BIT-348)", async () => {
    vi.mocked(fetchT3Connection).mockResolvedValue(CONNECTED);
    vi.mocked(fetchT3Hosts).mockResolvedValue([
      {
        id: "host-laptop",
        label: "Laptop",
        mcpUrl: "https://laptop.example.com/mcp",
        issuer: "https://laptop.example.com",
        connected: true,
        kind: "user",
        projectsRoot: "~/www",
        expiresAt: "2026-12-01T00:00:00.000Z",
        expiresInDays: 20,
        expiringSoon: false,
        expired: false,
        scope: "mcp:tools",
        connectedAt: TIMESTAMP,
      },
    ]);
    vi.mocked(fetchT3ProjectMappings).mockResolvedValue([
      {
        projectId: PROJECT.id,
        hostId: "host-laptop",
        t3ProjectId: "t3-proj",
        t3ProjectTitle: "Bitig",
        workspaceRoot: "~/www/bitig",
        updatedAt: TIMESTAMP,
      },
    ]);

    render(<ProjectT3Panel project={PROJECT} canManageHostFolder={false} />);

    const readonlyBox = await screen.findByTestId("project-bound-host-readonly");
    expect(readonlyBox).toHaveTextContent("Laptop");
    expect(readonlyBox).toHaveTextContent("~/www/bitig");
    expect(screen.queryByRole("button", { name: "Unregister folder" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reattach on another host" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send to T3" })).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Project T3 threads" })).not.toBeInTheDocument();
  });

  it("lets an owner attach an unmapped project when fetchT3Hosts returns a connected host even if project connection is unmapped (BIT-152)", async () => {
    vi.mocked(fetchT3Connection).mockResolvedValue({ connected: false });
    vi.mocked(fetchT3Hosts).mockResolvedValue([
      {
        id: "host-laptop",
        label: "Laptop",
        mcpUrl: "https://laptop.example.com/mcp",
        issuer: "https://laptop.example.com",
        connected: true,
        kind: "user",
        projectsRoot: "~/www",
        expiresAt: "2026-12-01T00:00:00.000Z",
        expiresInDays: 20,
        expiringSoon: false,
        expired: false,
        scope: "mcp:tools",
        connectedAt: TIMESTAMP,
      },
    ]);
    vi.mocked(fetchT3ProjectMappings).mockResolvedValue([]);

    render(<ProjectT3Panel project={PROJECT} canManageHostFolder />);

    expect(await screen.findByLabelText("Folder on T3 host")).toHaveValue("~/www/bitig");
    expect(screen.getByRole("button", { name: "Register" })).toBeInTheDocument();
  });
});
