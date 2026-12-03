import { describe, expect, it } from "vitest";
import {
  addChecklistItem,
  checklistProgress,
  currentChecklistStep,
  moveChecklistItem,
  removeChecklistItem,
  renameChecklistItem,
  setChecklistItemDone,
  setChecklistItemStatus,
} from "./checklist";
import type { ChecklistItem } from "./types";

const LIST: readonly ChecklistItem[] = [
  { text: "a", done: false },
  { text: "b", done: true },
  { text: "c", done: false },
];

describe("checklist edits", () => {
  it("counts progress, treating no list as empty", () => {
    expect(checklistProgress(LIST)).toEqual({ done: 1, total: 3 });
    expect(checklistProgress(undefined)).toEqual({ done: 0, total: 0 });
  });

  it("adds an unchecked item at the end", () => {
    expect(addChecklistItem(undefined, "x")).toEqual([{ text: "x", done: false }]);
    expect(addChecklistItem(LIST, "d").at(-1)).toEqual({ text: "d", done: false });
  });

  it("checks, renames and removes by position", () => {
    expect(setChecklistItemDone(LIST, 0, true)[0]).toEqual({ text: "a", done: true });
    expect(renameChecklistItem(LIST, 2, "z")[2]).toEqual({ text: "z", done: false });
    expect(removeChecklistItem(LIST, 1).map((i) => i.text)).toEqual(["a", "c"]);
  });

  it("sets a plan step state from startedAt and completedAt", () => {
    const started = "2026-01-01T00:00:00.000Z";
    const finished = "2026-01-02T00:00:00.000Z";
    const doing = setChecklistItemStatus(LIST, 0, "doing", started);
    expect(doing[0]).toEqual({ text: "a", done: false, startedAt: started });

    const done = setChecklistItemStatus(doing, 0, "done", finished);
    expect(done[0]).toEqual({ text: "a", done: true, startedAt: started, completedAt: finished });

    expect(setChecklistItemStatus(done, 0, "todo", finished)[0]).toEqual({ text: "a", done: false });
    expect(setChecklistItemStatus(LIST, 2, "skipped", finished)[2]).toEqual({
      text: "c",
      done: true,
      completedAt: finished,
    });
  });

  it("finds the step being worked on, which is unchecked and started", () => {
    const started = "2026-01-01T00:00:00.000Z";
    expect(currentChecklistStep(undefined)).toBeUndefined();
    expect(currentChecklistStep(LIST)).toBeUndefined();
    expect(currentChecklistStep([...LIST, { text: "d", done: false, startedAt: started }])).toEqual({
      text: "d",
      done: false,
      startedAt: started,
    });
  });

  it("refuses a plan step position outside the list", () => {
    expect(() => setChecklistItemStatus(LIST, 3, "done", "2026-01-01T00:00:00.000Z")).toThrow(RangeError);
  });

  it("moves an item in either direction", () => {
    expect(moveChecklistItem(LIST, 0, 2).map((i) => i.text)).toEqual(["b", "c", "a"]);
    expect(moveChecklistItem(LIST, 2, 0).map((i) => i.text)).toEqual(["c", "a", "b"]);
  });

  it("never mutates the input", () => {
    const before = LIST.map((item) => ({ ...item }));
    setChecklistItemDone(LIST, 0, true);
    moveChecklistItem(LIST, 0, 2);
    removeChecklistItem(LIST, 0);
    expect(LIST).toEqual(before);
  });

  it("rejects positions outside the list", () => {
    expect(() => setChecklistItemDone(LIST, 3, true)).toThrow(RangeError);
    expect(() => removeChecklistItem(LIST, -1)).toThrow(RangeError);
    expect(() => moveChecklistItem(LIST, 0, 1.5)).toThrow(RangeError);
  });
});
