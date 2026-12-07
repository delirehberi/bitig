import { useState } from "react";
import { checklistProgress, type ChecklistItem, type Project, type StorageProvider, type Task } from "@bitig/core";
import { isFeedbackTask } from "../../../domain/feedback-tasks";
import { formatFullTimestamp, formatTimeAgo } from "../../../domain/time-ago";
import { TaskAttachments } from "../TaskAttachments";
import { TaskFeedbackPanel } from "../TaskFeedbackPanel";
import { TaskHandoffs } from "../TaskHandoffs";
import { RailFacts } from "./RailFacts";
import { RailRelations } from "./RailRelations";
import { RailRunSection } from "./RailRunSection";
import { RailSummaryToggle } from "./RailSummaryToggle";
import type { TaskDetailPageProps } from "./types";
import type { TaskRunContext } from "./useTaskRunContext";

function ActorLine({
  verb,
  actor,
  at,
}: {
  readonly verb: string;
  readonly actor: string | undefined;
  readonly at: string;
}) {
  return (
    <>
      {verb}
      {actor ? ` by ${actor}` : ""} ·{" "}
      <time dateTime={at} title={formatFullTimestamp(at)}>
        {formatTimeAgo(at)}
      </time>
    </>
  );
}

function RailTimestamps({ task }: { readonly task: Task }) {
  return (
    <div className="mt-4 border-t border-rule pt-3 text-2xs text-ink-3">
      <div>
        <ActorLine verb="Created" actor={task.createdBy} at={task.createdAt} />
      </div>
      <div className="mt-0.5">
        <ActorLine verb="Updated" actor={task.updatedBy} at={task.updatedAt} />
      </div>
    </div>
  );
}

function RailAttachments({ task, storage }: { readonly task: Task; readonly storage: StorageProvider | undefined }) {
  return (
    <div>
      <dt className="sr-only">Attachments</dt>
      <dd className="m-0">
        {storage && <TaskHandoffs key={`handoffs-${task.id}`} taskId={task.id} />}
        {storage ? (
          <TaskAttachments key={`attachments-${task.id}`} storage={storage} taskId={task.id} />
        ) : (
          <span className="text-xs text-ink-3">No attachments</span>
        )}
      </dd>
    </div>
  );
}

/** Side rail (collapses into a details strip above the thread on narrow screens). */
export function TaskRail({
  page,
  project,
  run,
  checklist,
}: {
  readonly page: TaskDetailPageProps;
  readonly project: Project | undefined;
  readonly run: TaskRunContext;
  readonly checklist: readonly ChecklistItem[] | undefined;
}) {
  const { task, storage, feedbackApi } = page;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const subtasks = checklistProgress(checklist);

  return (
    <aside
      aria-label="Task details"
      className="order-first min-w-0 border-b border-rule md:order-none md:overflow-y-auto md:border-b-0 md:py-4 md:pl-4"
    >
      <RailSummaryToggle
        open={detailsOpen}
        onToggle={() => {
          setDetailsOpen((prev) => !prev);
        }}
        project={project}
        subtasks={subtasks}
        activeRun={run.activeRun}
      />

      <div data-testid="task-rail-content" className={`${detailsOpen ? "block pb-3" : "hidden"} md:block`}>
        <dl className="m-0 flex flex-col gap-3.5">
          <RailRunSection page={page} project={project} run={run} />
          <RailFacts task={task} project={project} subtasks={subtasks} />
          <RailRelations page={page} now={run.now} />
          <RailAttachments task={task} storage={storage} />
        </dl>

        {feedbackApi && isFeedbackTask(task) && (
          <TaskFeedbackPanel key={`feedback-${task.id}`} task={task} feedbackApi={feedbackApi} />
        )}

        <RailTimestamps task={task} />
      </div>
    </aside>
  );
}
