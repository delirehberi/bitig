import { z } from "zod";
import {
  DescriptionSchema,
  ProjectKeySchema,
  ProjectKindSchema,
  ProjectNameSchema,
  TaskPrioritySchema,
  TaskTitleSchema,
} from "./schema-base";

/** Most first tasks one project proposal carries (#BIT-277). */
export const PROJECT_PROPOSAL_TASKS_MAX = 20;

const ProjectProposalTaskSchema = z.strictObject({
  title: TaskTitleSchema,
  description: DescriptionSchema,
  priority: TaskPrioritySchema.exactOptional(),
});

export type ProjectProposalTask = z.output<typeof ProjectProposalTaskSchema>;

/**
 * A project drafted from a conversation without one (#BIT-277). The agent proposes it, a person
 * edits and confirms it, so the same shape is the input that creates the project.
 */
export const ProjectProposalSchema = z.strictObject({
  name: ProjectNameSchema,
  /** Derived from the name when omitted. */
  key: ProjectKeySchema.exactOptional(),
  kind: ProjectKindSchema,
  description: DescriptionSchema,
  tasks: z.array(ProjectProposalTaskSchema).max(PROJECT_PROPOSAL_TASKS_MAX),
});

export type ProjectProposal = z.output<typeof ProjectProposalSchema>;
export type CreateProjectFromConversationInput = z.input<typeof ProjectProposalSchema>;
