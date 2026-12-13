import { z } from "zod";
import { IdSchema, TimestampSchema } from "../checkpoint-schemas";
import { RunLevelKeySchema } from "../run-profile/levels";
import { RunProfileEffortSchema, RunProfileReasonSchema, RunProfileTouchesSchema } from "../run-profile/profile";
import { DependsOnSchema, DescriptionSchema, LabelsSchema, TaskPrioritySchema, TaskTitleSchema } from "../schema-base";

/** Most tasks one Distill reply can propose (#BIT-395). */
export const PROJECT_T3_PROPOSED_TASKS_MAX = 50;
export const PROJECT_T3_PROPOSAL_ERROR_MAX = 500;

/** The run profile fields an agent may propose; source and model stay out of its hands. */
export const ProposedRunProfileSchema = z.strictObject({
  level: RunLevelKeySchema.exactOptional(),
  effort: RunProfileEffortSchema.exactOptional(),
  touches: RunProfileTouchesSchema.exactOptional(),
  parallelSafe: z.boolean().exactOptional(),
  reason: RunProfileReasonSchema.exactOptional(),
});

/**
 * A task proposed in a conversation. Bitig assigns `id` when it captures the proposal and the draft
 * keeps it, so creating the same proposal twice cannot make a second task.
 */
export const ProposedTaskSchema = z.strictObject({
  id: IdSchema,
  title: TaskTitleSchema,
  description: DescriptionSchema,
  priority: TaskPrioritySchema.exactOptional(),
  labels: LabelsSchema.exactOptional(),
  parentId: IdSchema.exactOptional(),
  dependsOn: DependsOnSchema.exactOptional(),
  runProfile: ProposedRunProfileSchema.exactOptional(),
});

export type ProposedTask = z.output<typeof ProposedTaskSchema>;

/** New tasks from the last Distill reply, waiting for a person to create them as drafts (#BIT-395). */
export const ProjectT3TaskProposalSchema = z.strictObject({
  tasks: z.array(ProposedTaskSchema).max(PROJECT_T3_PROPOSED_TASKS_MAX),
  /** Why the agent's reply could not be used; `tasks` is then empty. */
  error: z.string().min(1).max(PROJECT_T3_PROPOSAL_ERROR_MAX).exactOptional(),
  /** Set once the drafts exist. */
  createdAt: TimestampSchema.exactOptional(),
});

export type ProjectT3TaskProposal = z.output<typeof ProjectT3TaskProposalSchema>;

/** Names the proposal the person reviewed, so a newer one is never created unseen. */
export const CreateT3TaskDraftsInputSchema = z.strictObject({ distilledAt: TimestampSchema });

export type CreateT3TaskDraftsInput = z.input<typeof CreateT3TaskDraftsInputSchema>;
