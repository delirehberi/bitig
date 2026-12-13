import { z } from "zod";
import { IdSchema, TaskActorSchema, TimestampSchema } from "../schemas";
import { ProjectProposalSchema } from "../project-proposal";
import { T3HostIdSchema } from "./host";
import { type T3WorkspaceStrategy, T3WorkspaceStrategySchema } from "./launch-modes";
import { T3_STOP_REASON_MAX } from "./live";
import { T3ModelSelectionOptionsSchema, T3ModelSelectionSchema } from "./models";
import { AgentRunStateSchema } from "./run-states";
import { ProjectT3TaskProposalSchema } from "./task-proposal";

/** Longest prompt or follow-up a person can send to a project-level T3 thread (#BIT-127). */
const PROJECT_T3_PROMPT_MAX = 20_000;
/** Longest title Bitig gives a project-level T3 thread, taken from the prompt's first line. */
export const PROJECT_T3_THREAD_TITLE_MAX = 120;
/** Longest distilled summary kept on a project-level T3 thread (#BIT-276). */
export const PROJECT_T3_DISTILL_SUMMARY_MAX = 2_000;
/** Project threads are usually environment checks, so they run in the project root by default. */
export const DEFAULT_PROJECT_T3_WORKSPACE_STRATEGY: T3WorkspaceStrategy = "root";

/** Mode of a project-level T3 thread: read-only planning partner vs coding/environment work (#BIT-270). */
const PROJECT_T3_THREAD_MODES = ["planning", "work"] as const;
export type ProjectT3ThreadMode = (typeof PROJECT_T3_THREAD_MODES)[number];
const ProjectT3ThreadModeSchema = z.enum(PROJECT_T3_THREAD_MODES);
export const DEFAULT_PROJECT_T3_THREAD_MODE: ProjectT3ThreadMode = "work";

/** How a conversation's title was set: automatically by Bitig or renamed manually (#BIT-273). */
const PROJECT_T3_THREAD_TITLE_SOURCES = ["auto", "manual"] as const;
export type ProjectT3ThreadTitleSource = (typeof PROJECT_T3_THREAD_TITLE_SOURCES)[number];
const ProjectT3ThreadTitleSourceSchema = z.enum(PROJECT_T3_THREAD_TITLE_SOURCES);
export const DEFAULT_PROJECT_T3_THREAD_TITLE_SOURCE: ProjectT3ThreadTitleSource = "auto";
export const PROJECT_T3_SHORT_TITLE_MAX_WORDS = 6;
export const PROJECT_T3_SHORT_TITLE_MAX_CHARS = 60;

/** A T3 thread Bitig started for a project without a task (#BIT-127). */
export const ProjectT3ThreadSchema = z.strictObject({
  id: IdSchema,
  /** Absent for a conversation without a project, which runs in the ideas workspace (#BIT-277). */
  projectId: IdSchema.exactOptional(),
  hostId: T3HostIdSchema.exactOptional(),
  t3ProjectId: z.string().trim().min(1).max(200),
  threadId: z.string().trim().min(1).max(256),
  title: z.string().trim().min(1).max(PROJECT_T3_THREAD_TITLE_MAX),
  titleSource: ProjectT3ThreadTitleSourceSchema.exactOptional(),
  link: z.string().trim().min(1).max(2048).exactOptional(),
  state: AgentRunStateSchema,
  /** Why the thread stopped or failed (e.g. usage limit, credit exhaustion, runtime error, #BIT-132). */
  stopReason: z.string().trim().min(1).max(T3_STOP_REASON_MAX).exactOptional(),
  model: z.string().trim().min(1).max(200).exactOptional(),
  providerInstanceId: z.string().trim().min(1).max(200).exactOptional(),
  modelOptions: T3ModelSelectionOptionsSchema.exactOptional(),
  workspaceStrategy: T3WorkspaceStrategySchema,
  mode: ProjectT3ThreadModeSchema.exactOptional(),
  startedBy: TaskActorSchema.exactOptional(),
  pinnedAt: TimestampSchema.exactOptional(),
  archivedAt: TimestampSchema.exactOptional(),
  /** Short summary of decisions, open questions and ideas, set by Distill (#BIT-276). */
  distillSummary: z.string().trim().min(1).max(PROJECT_T3_DISTILL_SUMMARY_MAX).exactOptional(),
  distilledAt: TimestampSchema.exactOptional(),
  taskProposal: ProjectT3TaskProposalSchema.exactOptional(),
  /** Set while a Distill follow-up waits for the agent's reply (#BIT-276). */
  distillRequestedAt: TimestampSchema.exactOptional(),
  /** Archive the conversation once its Distill reply arrived and any proposed tasks were created (#BIT-276). */
  distillArchiveRequested: z.boolean().exactOptional(),
  /** The project drafted from a conversation without one, waiting for a person to confirm it (#BIT-277). */
  projectProposal: ProjectProposalSchema.exactOptional(),
  /** Set while a project draft request waits for the agent's reply (#BIT-277). */
  proposalRequestedAt: TimestampSchema.exactOptional(),
  startedAt: TimestampSchema,
  updatedAt: TimestampSchema,
});

export type ProjectT3Thread = z.output<typeof ProjectT3ThreadSchema>;

export interface ProjectT3ThreadsResponse {
  readonly threads: ProjectT3Thread[];
}

/** Starts a project-level T3 thread with a person's prompt (#BIT-127, #BIT-270). */
export const StartProjectT3ThreadInputSchema = z.strictObject({
  prompt: z.string().trim().min(1).max(PROJECT_T3_PROMPT_MAX),
  mode: ProjectT3ThreadModeSchema.exactOptional(),
  workspaceStrategy: T3WorkspaceStrategySchema.exactOptional(),
  modelSelection: T3ModelSelectionSchema.exactOptional(),
});

export type StartProjectT3ThreadInput = z.input<typeof StartProjectT3ThreadInputSchema>;

/** The T3 project that conversations without a Bitig project run in (#BIT-277). */
export const T3IdeasWorkspaceSchema = z.strictObject({
  hostId: T3HostIdSchema,
  t3ProjectId: z.string().trim().min(1).max(200),
  t3ProjectTitle: z.string().trim().min(1).max(200),
  updatedAt: TimestampSchema,
});

export type T3IdeasWorkspace = z.output<typeof T3IdeasWorkspaceSchema>;

export const UpsertT3IdeasWorkspaceInputSchema = T3IdeasWorkspaceSchema.omit({ updatedAt: true });

export type UpsertT3IdeasWorkspaceInput = z.input<typeof UpsertT3IdeasWorkspaceInputSchema>;

/** Starts a conversation without a project; it is always a planning conversation (#BIT-277). */
export const StartIdeaT3ThreadInputSchema = z.strictObject({
  prompt: z.string().trim().min(1).max(PROJECT_T3_PROMPT_MAX),
  modelSelection: T3ModelSelectionSchema.exactOptional(),
});

export type StartIdeaT3ThreadInput = z.input<typeof StartIdeaT3ThreadInputSchema>;

export interface IdeaT3ThreadsResponse {
  readonly threads: ProjectT3Thread[];
  /** Projects that have at least one conversation, including projects without a T3 mapping. */
  readonly projectIds: string[];
}

/** Renames, pins/unpins, or archives/unarchives a project conversation (#BIT-273). */
export const UpdateProjectT3ThreadInputSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(PROJECT_T3_THREAD_TITLE_MAX).exactOptional(),
    pinned: z.boolean().exactOptional(),
    archived: z.boolean().exactOptional(),
  })
  .refine((input) => input.title !== undefined || input.pinned !== undefined || input.archived !== undefined, {
    message: "Provide at least one of title, pinned, or archived",
  });

export type UpdateProjectT3ThreadInput = z.input<typeof UpdateProjectT3ThreadInputSchema>;

/** Distills a conversation into a summary, decision notes and proposed tasks (#BIT-276). */
export const DistillProjectT3ThreadInputSchema = z.strictObject({
  archive: z.boolean().exactOptional(),
});

export type DistillProjectT3ThreadInput = z.input<typeof DistillProjectT3ThreadInputSchema>;

/** A follow-up to a project-level T3 thread; with `modelSelection`, the thread switches model first. */
export const SendProjectT3MessageInputSchema = z.strictObject({
  body: z.string().trim().min(1).max(PROJECT_T3_PROMPT_MAX),
  modelSelection: T3ModelSelectionSchema.exactOptional(),
});

export type SendProjectT3MessageInput = z.input<typeof SendProjectT3MessageInputSchema>;
