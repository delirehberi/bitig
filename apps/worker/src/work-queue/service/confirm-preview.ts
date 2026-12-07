import { actorOptions, itemCode, normalizeCode } from "./common";
import { assertOverrideLevelsExist, saveRunOverride } from "./overrides";
import { loadPlanContext } from "./plan-context";
import { assemblePlan, parseExplicitCodes } from "./planning";
import {
  WorkQueueNothingToQueueError,
  type ConfirmWorkQueueInput,
  type WorkQueuePlanRow,
  type WorkQueuePlanView,
  type WorkQueueServiceDeps,
} from "./types";

/** The rows this confirm approves, and every task it is about to queue by code. */
function selectTasks(preview: WorkQueuePlanView, ticked: ReadonlySet<string>) {
  const approvable = preview.rows.filter(
    (row) => row.classification === "needs_approval" && ticked.has(row.code) && row.taskId !== undefined,
  );
  const expected = new Map(
    [...preview.rows.filter((row) => row.queueable), ...approvable].flatMap((row) =>
      row.taskId === undefined ? [] : [[row.code, row.taskId] as const],
    ),
  );
  return { approvable, expected };
}

async function approveRows(
  deps: WorkQueueServiceDeps,
  input: ConfirmWorkQueueInput,
  rows: readonly WorkQueuePlanRow[],
): Promise<string[]> {
  const approved: string[] = [];
  for (const row of rows) {
    if (row.taskId === undefined) continue;
    await deps.t3.storage.updateTask(row.taskId, { pendingApproval: null }, actorOptions(input.actor));
    await input.onTaskApproved?.(row.taskId);
    approved.push(row.code);
  }
  return approved;
}

/**
 * Previews the listed codes, then applies the person's approvals and overrides. Resolves to the
 * approved codes and the codes the final plan is built from.
 */
export async function applyDecisions(
  deps: WorkQueueServiceDeps,
  input: ConfirmWorkQueueInput,
): Promise<{ approved: string[]; finalCodes: string[] }> {
  const previewContext = await loadPlanContext(deps);
  const requested = parseExplicitCodes(input.items, previewContext.projectRefs);
  const preview = await assemblePlan(deps, previewContext, requested);

  const ticked = new Set(input.approvals.map(normalizeCode));
  const { approvable, expected } = selectTasks(preview, ticked);
  if (expected.size === 0) throw new WorkQueueNothingToQueueError(preview);

  // Overrides and approvals only ever apply to tasks this confirm is about to queue.
  const overrides = input.overrides
    .map((override) => ({ ...override, code: normalizeCode(override.code) }))
    .filter((override) => expected.has(override.code));
  await assertOverrideLevelsExist(deps, overrides);

  const approved = await approveRows(deps, input, approvable);
  for (const override of overrides) {
    const taskId = expected.get(override.code);
    if (taskId !== undefined) await saveRunOverride(deps, taskId, override, input.actor);
  }

  // Tasks left pending approval are not queued, so they must not shape lanes or waves.
  const unapproved = new Set(
    preview.rows
      .filter((row) => row.classification === "needs_approval" && !ticked.has(row.code))
      .map((row) => row.code),
  );
  return { approved, finalCodes: requested.items.map(itemCode).filter((code) => !unapproved.has(code)) };
}
