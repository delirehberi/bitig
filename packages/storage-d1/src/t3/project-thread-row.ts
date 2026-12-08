import { type ProjectT3Thread, ProjectT3ThreadSchema, toTimestamp } from "@bitig/core";
import type { ProjectT3ThreadRecord } from "../schema";
import { omitNullish, optionalTimestamp, parseModelOptions } from "./values";

export function toProjectT3Thread(row: ProjectT3ThreadRecord): ProjectT3Thread {
  return ProjectT3ThreadSchema.parse({
    id: row.id,
    t3ProjectId: row.t3ProjectId,
    threadId: row.threadId,
    title: row.title,
    titleSource: row.titleSource,
    state: row.state,
    workspaceStrategy: row.workspaceStrategy,
    mode: row.mode,
    ...omitNullish({
      projectId: row.projectId,
      hostId: row.hostId,
      link: row.link,
      model: row.model,
      providerInstanceId: row.providerInstanceId,
      modelOptions: parseModelOptions(row.modelOptions),
      startedBy: row.startedBy,
      pinnedAt: optionalTimestamp(row.pinnedAt),
      archivedAt: optionalTimestamp(row.archivedAt),
      distillSummary: row.distillSummary,
      taskProposal: row.taskProposal,
      distilledAt: optionalTimestamp(row.distilledAt),
      distillRequestedAt: optionalTimestamp(row.distillRequestedAt),
      projectProposal: row.projectProposal,
      proposalRequestedAt: optionalTimestamp(row.proposalRequestedAt),
    }),
    ...(row.distillArchiveRequested ? { distillArchiveRequested: true } : {}),
    startedAt: toTimestamp(new Date(row.startedAt)),
    updatedAt: toTimestamp(new Date(row.updatedAt)),
  });
}
