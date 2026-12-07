import { z } from "zod";

const T3_WORKSPACE_STRATEGIES = ["worktree", "root"] as const;
export type T3WorkspaceStrategy = (typeof T3_WORKSPACE_STRATEGIES)[number];
export const T3WorkspaceStrategySchema = z.enum(T3_WORKSPACE_STRATEGIES);

/** Permission and approval scope modes accepted by T3's `t3_thread_launch` `runtimeMode` (#BIT-166). */
const T3_RUNTIME_MODES = [
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
] as const;
export type T3RuntimeMode = (typeof T3_RUNTIME_MODES)[number];
export const T3RuntimeModeSchema = z.enum(T3_RUNTIME_MODES);

/** Interaction modes accepted by T3's `t3_thread_launch` `interactionMode` (#BIT-270). */
export type T3InteractionMode = "default" | "plan";
