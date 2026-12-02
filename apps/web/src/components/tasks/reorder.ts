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

/**
 * The `order` values to write so `task` lands at `index` in `column`, a board
 * column in `compareTasks` order (it may or may not contain `task` already).
 * Usually one write: the moved task takes a value between its new neighbours.
 * When the neighbours leave no room (unset orders, or equal values), the whole
 * column is renumbered with increasing integers and only the tasks whose order
 * changes are written. `reservedOrders` (e.g. hidden umbrella children in the
 * same column) are never assigned so visible reorders never collide with hidden
 * tasks' `order` values (#BIT-256).
 * `index` counts positions in the column without `task`; dropping a task where
 * it already is returns no changes.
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
  const prev = rest[at - 1]?.order;
  const next = rest[at]?.order;
  const hasPrev = at > 0;
  const hasNext = at < rest.length;

  if (!hasPrev && !hasNext) {
    let candidate = task.order ?? 0;
    while (reserved.has(candidate)) candidate += 1;
    return [{ task, order: candidate }];
  }
  if (!hasPrev && next !== undefined) {
    let candidate = next - 1;
    while (reserved.has(candidate)) candidate -= 1;
    return [{ task, order: candidate }];
  }
  if (!hasNext && prev !== undefined) {
    let candidate = prev + 1;
    while (reserved.has(candidate)) candidate += 1;
    return [{ task, order: candidate }];
  }
  if (prev !== undefined && next !== undefined) {
    const mid = findMidpointBetween(prev, next, reserved);
    if (mid !== undefined) return [{ task, order: mid }];
  }

  const final = [...rest.slice(0, at), task, ...rest.slice(at)];
  let nextOrder = 0;
  return final.flatMap((t) => {
    while (reserved.has(nextOrder)) nextOrder += 1;
    const assigned = nextOrder;
    nextOrder += 1;
    return t.id === task.id || t.order !== assigned ? [{ task: t, order: assigned }] : [];
  });
}
