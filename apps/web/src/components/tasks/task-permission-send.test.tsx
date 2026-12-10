import { InMemoryStorage, T3_PERMISSION_SEND_WARNING } from "@bitig/core";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useTaskComposerController } from "./use-task-composer";
import { useCommentComposerState } from "./comment-composer-state";
import { makeRun } from "./TaskT3Section.fixtures";
import * as t3Service from "../../services/t3";

describe("task permission send guards (#BIT-394)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([true, false])("guards the page composer only for permissions (%s)", async (hasPermissionRequest) => {
    const storage = new InMemoryStorage();
    const project = await storage.createProject({ name: "Bitig" });
    const task = await storage.saveTask({ projectId: project.id, title: "Request" });
    const addComment = vi.fn((body: string) => storage.addComment({ taskId: task.id, body, authorType: "human" }));
    const reply = vi.spyOn(t3Service, "replyToTaskT3Run").mockResolvedValue({
      run: makeRun(task.id, "working"),
      comment: await storage.addComment({ taskId: task.id, body: "Continue", authorType: "human" }),
    });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { result } = renderHook(() =>
      useTaskComposerController({
        taskId: task.id,
        addComment,
        storage,
        t3: { run: makeRun(task.id, "waiting_for_approval"), capabilities: [], hasPermissionRequest },
      }),
    );
    act(() => {
      result.current.setDraft("Continue");
    });
    act(() => {
      result.current.onSubmit();
    });
    expect(confirm).toHaveBeenCalledTimes(hasPermissionRequest ? 1 : 0);
    await waitFor(() => {
      expect(reply).toHaveBeenCalledTimes(hasPermissionRequest ? 0 : 1);
    });
    if (hasPermissionRequest) expect(confirm).toHaveBeenCalledWith(T3_PERMISSION_SEND_WARNING);
  });

  it("keeps a cancelled modal reply intact and sends it only after confirmation", async () => {
    const storage = new InMemoryStorage();
    const project = await storage.createProject({ name: "Bitig" });
    const task = await storage.saveTask({ projectId: project.id, title: "Request" });
    const addComment = vi.fn((body: string) => storage.addComment({ taskId: task.id, body, authorType: "human" }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { result } = renderHook(() =>
      useCommentComposerState({
        taskId: task.id,
        storage,
        addComment,
        onResolve: undefined,
        setSaveError: vi.fn(),
        t3: { run: makeRun(task.id, "waiting_for_approval"), capabilities: [], hasPermissionRequest: true },
      }),
    );
    act(() => {
      result.current.setDraft("Continue");
    });
    await act(async () => {
      await result.current.submit();
    });
    expect(confirm).toHaveBeenCalledWith(T3_PERMISSION_SEND_WARNING);
    expect(addComment).not.toHaveBeenCalled();
    expect(result.current.draft).toBe("Continue");
    confirm.mockReturnValue(true);
    await act(async () => {
      await result.current.submit();
    });
    expect(addComment).toHaveBeenCalledWith("Continue");
  });
});
