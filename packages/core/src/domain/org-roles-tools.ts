/**
 * Bitig MCP tools that run-scoped role allowlists rely on (#BIT-410). Kept dependency-free so role
 * templates and the Worker's authorization can both import them without a module cycle.
 */

/**
 * Tools every run needs to report its own progress and finish. Every launch prompt asks for them, so
 * they are allowed for any active run whatever its role allowlist says.
 */
export const RUN_PROGRESS_TOOLS: readonly string[] = [
  "get_task",
  "resume_from_checkpoint",
  "add_comment",
  "update_task",
  "set_plan",
  "set_plan_step",
  "save_checkpoint",
  "report_checks",
  "report_t3_git_metadata",
  "complete_task",
];

/** Tools an umbrella run uses to start child tasks and merge their branches. Granted to umbrella-capable roles only. */
export const UMBRELLA_RUN_TOOLS: readonly string[] = ["start_ready_children", "start_t3_thread", "report_child_merge"];
