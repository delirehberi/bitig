import type { ReviewTask, ReviewTaskState } from "./types";

const STATE_PILL_CLASSES: Readonly<Record<ReviewTaskState, string>> = {
  pending: "border-dashed border-rule-strong bg-paper-3 text-ink",
  approved: "border-ok/30 bg-ok-soft text-ok",
  rejected: "border-rule bg-paper-2 text-ink-3",
};

const CHIP_CLASSES = "rounded-xs border border-rule bg-paper-2 px-1.5 py-0.5 text-2xs text-ink-2";

/** Code, status, title, description and attributes of a drafted task. */
export function TaskReviewSummary({ task }: { readonly task: ReviewTask }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {task.code && <span className="font-mono text-xs font-semibold text-accent-ink">{task.code}</span>}
        <span className={`rounded-pill border px-2 py-0.5 text-2xs font-semibold ${STATE_PILL_CLASSES[task.state]}`}>
          {task.statusLabel}
        </span>
      </div>
      <h4
        className={`m-0 break-words text-sm font-semibold ${task.state === "rejected" ? "text-ink-3 line-through" : "text-ink"}`}
      >
        {task.title}
      </h4>
      {task.description && (
        <p className="m-0 max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-xs text-ink-2">
          {task.description}
        </p>
      )}
      <ul aria-label="Task attributes" className="m-0 flex list-none flex-wrap gap-1 p-0">
        <li className={CHIP_CLASSES}>Project: {task.projectLabel}</li>
        <li className={CHIP_CLASSES}>Priority: {task.priority ?? "none"}</li>
        <li className={CHIP_CLASSES}>Run level: {task.runLevel ?? "not set"}</li>
        {task.labels.map((label) => (
          <li key={label} className={`${CHIP_CLASSES} font-mono`}>
            {label}
          </li>
        ))}
      </ul>
    </div>
  );
}
