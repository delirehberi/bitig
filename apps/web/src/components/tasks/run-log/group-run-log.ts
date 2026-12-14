import type { ChecklistItem, RunLogEntry, RunLogKind } from "@bitig/core";

/** Kinds that repeat a lot and collapse into one "Ran 2 commands"-style block (#BIT-286). */
const COLLAPSIBLE_KINDS: ReadonlySet<RunLogKind> = new Set<RunLogKind>([
  "command",
  "edit",
  "read",
  "thinking",
  "other",
]);

export function isCollapsibleKind(kind: RunLogKind): boolean {
  return COLLAPSIBLE_KINDS.has(kind);
}

/** One row of the run log: a single message, or consecutive entries of the same kind. */
export interface RunLogBlock {
  /** Position of the block's first entry; unique within a run. */
  readonly key: string;
  readonly title: string;
  /** Chronological. */
  readonly entries: readonly RunLogEntry[];
}

/** Consecutive entries that happened while one plan step was `doing`, or outside any step. */
export interface RunLogSection {
  /** Position of the section's first entry; a step that is returned to has several sections. */
  readonly key: string;
  readonly title: string;
  /** In thread order. */
  readonly blocks: readonly RunLogBlock[];
}

function plural(count: number, singular: string, pluralForm: string): string {
  return count === 1 ? singular : pluralForm;
}

function blockTitle(entries: readonly RunLogEntry[]): string {
  const [first] = entries;
  const count = entries.length;
  if (!first) return "";
  switch (first.kind) {
    case "command":
      return `Ran ${String(count)} ${plural(count, "command", "commands")}`;
    case "edit":
      return `Changed ${String(count)} ${plural(count, "file", "files")}`;
    case "read":
      return `Read ${String(count)} ${plural(count, "file", "files")}`;
    case "thinking":
      return `Thought ${String(count)} ${plural(count, "time", "times")}`;
    case "other":
      return count === 1 ? first.label : `${String(count)} other events`;
    default:
      return first.label;
  }
}

/** Chronological entries folded into blocks; a run of same-kind collapsible entries becomes one block. */
function toBlocks(entries: readonly RunLogEntry[]): RunLogBlock[] {
  const runs: RunLogEntry[][] = [];
  for (const entry of entries) {
    const last = runs.at(-1);
    if (last && isCollapsibleKind(entry.kind) && last[0]?.kind === entry.kind) last.push(entry);
    else runs.push([entry]);
  }
  return runs.map((run) => ({ key: String(run[0]?.position ?? 0), title: blockTitle(run), entries: run }));
}

interface PlanStep {
  readonly index: number;
  readonly text: string;
  readonly startedAt: number;
  readonly completedAt: number | undefined;
}

function planSteps(checklist: readonly ChecklistItem[]): PlanStep[] {
  const steps: PlanStep[] = [];
  checklist.forEach((item, index) => {
    if (item.startedAt === undefined) return;
    steps.push({
      index,
      text: item.text,
      startedAt: Date.parse(item.startedAt),
      completedAt: item.completedAt !== undefined ? Date.parse(item.completedAt) : undefined,
    });
  });
  return steps;
}

/** The step that was `doing` at `at`: from its start up to its completion (or onward while it is open). */
function stepAt(steps: readonly PlanStep[], at: string): PlanStep | undefined {
  const time = Date.parse(at);
  let match: PlanStep | undefined;
  for (const step of steps) {
    if (time >= step.startedAt && (step.completedAt === undefined || time <= step.completedAt)) match = step;
  }
  return match;
}

function sectionTitle(step: PlanStep | undefined, hasPlan: boolean): string {
  if (step) return `Step ${String(step.index + 1)}: ${step.text}`;
  return hasPlan ? "Outside plan steps" : "Run activity";
}

/**
 * Splits a run transcript into sections without changing the thread's order (#BIT-459): read top to
 * bottom, the entries are in the order of their T3 positions. A new section starts whenever the plan step
 * that was `doing` changes (#BIT-286), so entries between two steps stay between them.
 */
export function groupRunLog(entries: readonly RunLogEntry[], checklist: readonly ChecklistItem[]): RunLogSection[] {
  const steps = planSteps(checklist);
  const groups: { readonly step: PlanStep | undefined; readonly entries: RunLogEntry[] }[] = [];
  for (const entry of entries.toSorted((a, b) => a.position - b.position)) {
    const step = stepAt(steps, entry.at);
    const last = groups.at(-1);
    if (last && last.step === step) last.entries.push(entry);
    else groups.push({ step, entries: [entry] });
  }
  return groups.map((group) => ({
    key: String(group.entries[0]?.position ?? 0),
    title: sectionTitle(group.step, steps.length > 0),
    blocks: toBlocks(group.entries),
  }));
}
