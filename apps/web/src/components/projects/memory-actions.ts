import { useState } from "react";
import type { ProjectMemoryEntry, ResolveProjectMemoryContradictionInput } from "@bitig/core";
import {
  createProjectMemory,
  deleteProjectMemory,
  resolveProjectMemoryContradiction,
  updateProjectMemory,
  verifyProjectMemory,
} from "../../services/project-memory";
import { draftToCreateInput, draftToUpdatePatch, type MemoryEntryDraft } from "./memory-draft";
import { errorMessage, type useMemoryNotices } from "./memory-hooks";

type EntryList = ProjectMemoryEntry[] | null;
type SetEntryList = (change: (prev: EntryList) => EntryList) => void;

function upsertEntryInList(
  list: EntryList,
  updated: ProjectMemoryEntry,
  superseded?: ProjectMemoryEntry | null,
): EntryList {
  if (list === null) return null;
  let next = list.map((item) => {
    if (superseded?.id === item.id) return superseded;
    if (item.id === updated.id) return updated;
    return item;
  });
  if (!next.some((item) => item.id === updated.id)) {
    next = [updated, ...next];
  }
  return next;
}

interface MemoryActionsInput {
  readonly projectId: string;
  readonly setEntries: SetEntryList;
  readonly setResults: SetEntryList;
  readonly notices: ReturnType<typeof useMemoryNotices>;
}

/** Runs one action on an entry, marking it busy and reporting a failure. */
function useEntryAction(notices: MemoryActionsInput["notices"]) {
  const [busyEntryId, setBusyEntryId] = useState<string | null>(null);

  async function runEntryAction(entry: ProjectMemoryEntry, action: () => Promise<void>): Promise<void> {
    notices.clearNotices();
    setBusyEntryId(entry.id);
    try {
      await action();
    } catch (err) {
      notices.setActionError(errorMessage(err, "Could not update memory entry."));
    } finally {
      setBusyEntryId(null);
    }
  }

  return { busyEntryId, runEntryAction };
}

/** Writes to project memory and mirrors each change into the loaded list and the search results. */
export function useMemoryActions({ projectId, setEntries, setResults, notices }: MemoryActionsInput) {
  const { busyEntryId, runEntryAction } = useEntryAction(notices);
  const changeBoth = (change: (prev: EntryList) => EntryList): void => {
    setEntries(change);
    setResults(change);
  };

  async function save(editing: ProjectMemoryEntry | null, draft: MemoryEntryDraft): Promise<void> {
    if (editing) {
      const updated = await updateProjectMemory(projectId, editing.id, draftToUpdatePatch(draft));
      changeBoth((prev) => upsertEntryInList(prev, updated));
      notices.setNotice("Entry saved and marked authoritative.");
      return;
    }
    const created = await createProjectMemory(projectId, draftToCreateInput(draft));
    setEntries((prev) => [created, ...(prev ?? [])]);
    setResults((prev) => (prev ? [created, ...prev] : prev));
    notices.setNotice("Memory entry created and marked authoritative.");
  }

  function verify(entry: ProjectMemoryEntry): void {
    void runEntryAction(entry, async () => {
      const verified = await verifyProjectMemory(projectId, entry.id);
      changeBoth((prev) => upsertEntryInList(prev, verified));
      notices.setNotice(`Marked "${verified.title}" verified.`);
    });
  }

  function remove(entry: ProjectMemoryEntry, onRemoved: () => void): void {
    void runEntryAction(entry, async () => {
      await deleteProjectMemory(projectId, entry.id);
      changeBoth((prev) => prev?.filter((item) => item.id !== entry.id) ?? prev);
      onRemoved();
      notices.setNotice(`Deleted "${entry.title}".`);
    });
  }

  async function resolve(target: ProjectMemoryEntry, input: ResolveProjectMemoryContradictionInput): Promise<void> {
    const result = await resolveProjectMemoryContradiction(projectId, target.id, input);
    changeBoth((prev) => upsertEntryInList(prev, result.entry, result.superseded));
    notices.setNotice("Contradiction resolved and marked authoritative.");
  }

  return { busyEntryId, save, verify, remove, resolve };
}
