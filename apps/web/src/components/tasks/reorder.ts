import type { Task } from "@bitig/core";

export interface OrderChange {
  readonly task: Task;
  readonly order: number;
}

function findMidpointBetween(
  prev: number,
  next: number,
  reserved: ReadonlySet<number>,
): number | undefined {
  const firstMid = (prev + next) / 2;
  if (!(firstMid > prev && firstMid < next)) return undefined;
  if (!reserved.has(firstMid)) return firstMid;

  // Breadth-first bisection picks the shallowest unoccupied binary fraction inside (prev, next).
  const queue: [number, number][] = [
    [prev, firstMid],
    [firstMid, next],
  ];
  const maxChecks = reserved.size * 2 + 8;
  for (let i = 0; i < queue.length && i < maxChecks; i += 1) {
    const interval = queue[i];
    if (!interval) break;
    const [lo, hi] = interval;
    const mid = (lo + hi) / 2;
    if (!(mid > lo && mid < hi)) continue;
    if (!reserved.has(mid)) return mid;
    queue.push([lo, mid], [mid, hi]);
  }
  return undefined;
}

function stepUntilFree(start: number, step: -1 | 1, reserved: ReadonlySet<number>): number {
  let candidate = start;
  while (reserved.has(candidate)) candidate += step;
  return candidate;
}

function getNeighborOrder(rest: readonly Task[], idx: number): number | undefined {
  if (idx < 0 || idx >= rest.length) return undefined;
  return rest[idx]?.order;
}

function tryBoundaryOrderSlot(opts: {
  readonly hasPrev: boolean;
  readonly hasNext: boolean;
  readonly prev: number | undefined;
  readonly next: number | undefined;
  readonly reserved: ReadonlySet<number>;
}): number | undefined {
  if (!opts.hasPrev && opts.next !== undefined) return stepUntilFree(opts.next - 1, -1, opts.reserved);
  if (!opts.hasNext && opts.prev !== undefined) return stepUntilFree(opts.prev + 1, 1, opts.reserved);
  return undefined;
}

function trySingleOrderSlot(
  rest: readonly Task[],
  at: number,
  task: Task,
  reserved: ReadonlySet<number>,
): number | undefined {
  if (rest.length === 0) return stepUntilFree(task.order ?? 0, 1, reserved);

  const hasPrev = at > 0;
  const hasNext = at < rest.length;
  const prev = getNeighborOrder(rest, at - 1);
  const next = getNeighborOrder(rest, at);

  const boundary = tryBoundaryOrderSlot({ hasPrev, hasNext, prev, next, reserved });
  if (boundary !== undefined) return boundary;
  if (prev !== undefined && next !== undefined) return findMidpointBetween(prev, next, reserved);
  return undefined;
}

function renumberColumn(
  rest: readonly Task[],
  at: number,
  task: Task,
  reserved: ReadonlySet<number>,
): OrderChange[] {
  const final = [...rest.slice(0, at), task, ...rest.slice(at)];
  let nextOrder = 0;
  return final.flatMap((t) => {
    nextOrder = stepUntilFree(nextOrder, 1, reserved);
    const assigned = nextOrder;
    nextOrder += 1;
    return t.id === task.id || t.order !== assigned ? [{ task: t, order: assigned }] : [];
  });
}

/**
 * The `order` values to write so `task` lands at `index` in `column`, a board
 * column in `compareTasks` order (it may or may not contain `task` already).
 */
export function planMove(
  column: readonly Task[],
  task: Task,
  index: number,
  reservedOrders?: ReadonlySet<number>,
): OrderChange[] {
  const reserved = reservedOrders ?? new Set<number>();
  const rest = column.filter((t) => t.id !== task.id);
  const at = Math.max(0, Math.min(index, rest.length));
  if (column.findIndex((t) => t.id === task.id) === at) return [];

  const singleSlot = trySingleOrderSlot(rest, at, task, reserved);
  if (singleSlot !== undefined) return [{ task, order: singleSlot }];
  return renumberColumn(rest, at, task, reserved);
}
