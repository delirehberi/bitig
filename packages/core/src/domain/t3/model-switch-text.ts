/** The comment recorded on a task when its thread switches models. */
export function buildT3ModelSwitchComment(from: string, to: string): string {
  return `Model switched from ${from} to ${to}.`;
}

/**
 * The line put before a person's reply after a model switch. The new model receives only a bounded
 * history from T3, so it is told to restore context from the task's Bitig checkpoint first.
 */
export function buildT3ModelSwitchNotice(taskLabel: string, to: string): string {
  return (
    `The thread switched to ${to}. Before continuing, restore context for ${taskLabel}: call ` +
    `resume_from_checkpoint({ taskId: "${taskLabel}" }) if that tool is available, otherwise call ` +
    `get_task({ id: "${taskLabel}" }); then read the task's comments. A missing checkpoint tool is not a blocker.`
  );
}
