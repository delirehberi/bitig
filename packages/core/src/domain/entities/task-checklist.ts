import type { ChecklistItem } from "../types";

export function stampChecklistOnCreate(
  checklist: readonly ChecklistItem[] | undefined,
  now: string,
): ChecklistItem[] | undefined {
  if (checklist === undefined || checklist.length === 0) return undefined;
  return checklist.map((item) => {
    const next: ChecklistItem = { text: item.text, done: item.done };
    if (item.startedAt !== undefined) next.startedAt = item.startedAt;
    if (item.done) next.completedAt = item.completedAt ?? now;
    return next;
  });
}

export function stampChecklistOnUpdate(
  previous: readonly ChecklistItem[] | undefined,
  patch: readonly ChecklistItem[] | null | undefined,
  now: string,
): ChecklistItem[] | undefined {
  if (patch === undefined) return previous?.map((item) => ({ ...item }));
  if (patch === null || patch.length === 0) return undefined;

  const prevItems = previous ?? [];
  const usedPrev = new Set<number>();

  return patch.map((item, index) => {
    const matchedIndex = matchChecklistItem({ item, index, previous: prevItems, usedPrev, patchLength: patch.length });
    if (matchedIndex !== undefined) usedPrev.add(matchedIndex);
    const matched = matchedIndex !== undefined ? prevItems[matchedIndex] : undefined;

    return stampUpdatedItem(item, matched, now);
  });
}

function matchChecklistItem({
  item,
  index,
  previous,
  usedPrev,
  patchLength,
}: {
  item: ChecklistItem;
  index: number;
  previous: readonly ChecklistItem[];
  usedPrev: ReadonlySet<number>;
  patchLength: number;
}): number | undefined {
  const sameSlot = previous[index];
  if (sameSlot !== undefined && !usedPrev.has(index) && sameSlot.text === item.text) return index;
  const matching = previous.findIndex(
    (candidate, candidateIndex) => !usedPrev.has(candidateIndex) && candidate.text === item.text,
  );
  if (matching !== -1) return matching;
  if (previous.length === patchLength && !usedPrev.has(index)) return index;
  return undefined;
}

function stampUpdatedItem(item: ChecklistItem, matched: ChecklistItem | undefined, now: string): ChecklistItem {
  const next: ChecklistItem = { text: item.text, done: item.done };
  // Only a finished step keeps its start time from the stored item; an unchecked
  // step takes exactly what the client sent, so `todo` can clear `startedAt`.
  const startedAt = item.startedAt ?? (item.done ? matched?.startedAt : undefined);
  if (startedAt !== undefined) next.startedAt = startedAt;
  if (item.done) {
    next.completedAt = item.completedAt ?? (matched?.done ? matched.completedAt : undefined) ?? now;
  }
  return next;
}
