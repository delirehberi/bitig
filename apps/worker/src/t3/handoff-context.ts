import { compareCheckpoints, composeHandoffContext, ValidationError, type Task } from "@bitig/core";
import type { T3ServiceDeps } from "./service";

export async function loadHandoffContext(deps: T3ServiceDeps, task: Task): Promise<string | undefined> {
  const handoff = await deps.store.handoffs.latest(task.id);
  if (!handoff) return undefined;
  if (handoff.packet.suggested_next_role && (!handoff.confirmedAt || handoff.nextRoleId !== task.roleId)) {
    throw new ValidationError("A person must confirm the latest handoff's next role before launching", [
      { code: "custom", path: ["roleId"], message: "Confirm the latest handoff in task details" },
    ]);
  }
  const checkpoints = await deps.storage.getCheckpoints(task.id);
  return composeHandoffContext(handoff, checkpoints.sort(compareCheckpoints).at(-1));
}
