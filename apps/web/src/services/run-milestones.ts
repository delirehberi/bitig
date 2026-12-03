import { RunMilestoneListSchema, type RunMilestone } from "@bitig/core";
import { request } from "./run-orchestration";

/** A task's run timeline milestones, oldest first (#BIT-285). */
export function fetchRunMilestones(taskId: string, signal?: AbortSignal): Promise<RunMilestone[]> {
  return request(
    `/api/tasks/${encodeURIComponent(taskId)}/run-milestones`,
    { signal, withActiveOrg: true, fallback: "Could not load run milestones" },
    (body: unknown): body is RunMilestone[] => RunMilestoneListSchema.safeParse(body).success,
  );
}
