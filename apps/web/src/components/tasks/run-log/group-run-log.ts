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

/** The entries that happened while one plan step was `doing`, or outside any step. */
export interface RunLogSection {
  readonly key: string;
  readonly title: string;
  /** Newest first, like the rest of the run log. */
  readonly blocks: readonly RunLogBlock[];
}

const UNPLANNED_KEY = "unplanned";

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

/**
 * Groups a run transcript under the plan step that was `doing` when each entry happened (#BIT-286).
 * Sections are newest step first; entries before any step started, or without a plan, form a last section.
 */
export function groupRunLog(entries: readonly RunLogEntry[], checklist: readonly ChecklistItem[]): RunLogSection[] {
  const steps = planSteps(checklist);
  const byStep = new Map<number | typeof UNPLANNED_KEY, RunLogEntry[]>();
  for (const entry of [...entries].sort((a, b) => a.position - b.position)) {
    const step = stepAt(steps, entry.at);
    const key = step ? step.index : UNPLANNED_KEY;
    const list = byStep.get(key);
    if (list) list.push(entry);
    else byStep.set(key, [entry]);
  }

  const sections: RunLogSection[] = [];
  for (const [key, list] of byStep) {
    const blocks = toBlocks(list).reverse();
    if (key === UNPLANNED_KEY) {
      const title = steps.length > 0 ? "Outside plan steps" : "Run activity";
      sections.push({ key: UNPLANNED_KEY, title, blocks });
      continue;
    }
    const step = steps.find((candidate) => candidate.index === key);
    sections.push({
      key: String(key),
      title: `Step ${String(key + 1)}: ${step?.text ?? ""}`,
      blocks,
    });
  }
  return sections.sort((a, b) => {
    if (a.key === UNPLANNED_KEY) return 1;
    if (b.key === UNPLANNED_KEY) return -1;
    return Number(b.key) - Number(a.key);
  });
}
