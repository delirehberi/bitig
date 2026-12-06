import { act, renderHook, waitFor } from "@testing-library/react";
import { InMemoryStorage } from "@bitig/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { trackEvent } from "../services/analytics";
import { createMcpToken, listMcpTokens, revokeMcpToken } from "../services/mcp-tokens";
import { CREATED_TOKEN, TOKEN_METADATA } from "../test/mcp-token-fixtures";
import { useMcpTokens } from "./useMcpTokens";
import { useProjects } from "./useProjects";
import { useTasks } from "./useTasks";

vi.mock("../services/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("../services/mcp-tokens", () => ({
  createMcpToken: vi.fn(),
  listMcpTokens: vi.fn(),
  revokeMcpToken: vi.fn(),
}));

describe("core usage analytics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("tracks project_created with its kind and whether it is the first project", async () => {
    const storage = new InMemoryStorage();
    const { result } = renderHook(() => useProjects(storage));
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    await act(async () => {
      await result.current.createProject({ name: "Bitig Web", kind: "hobby" });
    });
    expect(trackEvent).toHaveBeenLastCalledWith("project_created", { kind: "hobby", is_first_project: true });

    await act(async () => {
      await result.current.createProject({ name: "Worker API", kind: "paid" });
    });
    expect(trackEvent).toHaveBeenLastCalledWith("project_created", { kind: "paid", is_first_project: false });
  });

  it("tracks task_created and marks only the first task of the loaded scope", async () => {
    const storage = new InMemoryStorage();
    const project = await storage.createProject({ name: "Bitig Web", kind: "hobby" }, { actor: "test" });
    const { result } = renderHook(() => useTasks(storage, project.id));
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    await act(async () => {
      await result.current.saveTask({ projectId: project.id, title: "Write the first task" });
    });
    expect(trackEvent).toHaveBeenLastCalledWith("task_created", { is_first_task: true });

    await act(async () => {
      await result.current.saveTask({ projectId: project.id, title: "Write the second task" });
    });
    expect(trackEvent).toHaveBeenLastCalledWith("task_created", { is_first_task: false });
  });

  it("tracks mcp_token_created without the token or its label", async () => {
    vi.mocked(listMcpTokens).mockResolvedValue([]);
    vi.mocked(createMcpToken).mockResolvedValue(CREATED_TOKEN);
    vi.mocked(revokeMcpToken).mockResolvedValue(TOKEN_METADATA);
    const { result } = renderHook(() => useMcpTokens());
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    await act(async () => {
      await result.current.create({ label: TOKEN_METADATA.label, transport: "bearer", expiresAt: null });
    });
    expect(trackEvent).toHaveBeenCalledWith("mcp_token_created");
    expect(JSON.stringify(vi.mocked(trackEvent).mock.calls)).not.toContain(CREATED_TOKEN.token);
  });
});
