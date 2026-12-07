import { formatDuration, type Task, type getTaskTiming } from "@bitig/core";
import {
  Bot,
  Calendar,
  CheckCircle2,
  Clock,
  PlayCircle,
  Tag,
  type LucideIcon,
} from "lucide-react";
import { formatFullTimestamp, formatTimeAgo } from "../../../domain/time-ago";

interface FieldProps {
  readonly label: string;
  readonly icon?: LucideIcon | undefined;
  readonly children: React.ReactNode;
}

function Field({ label, icon: Icon, children }: FieldProps) {
  return (
    <div>
      <dt className="flex items-center gap-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">
        {Icon && <Icon size={12} aria-hidden="true" />}
        {label}
      </dt>
      <dd className="m-0 mt-1 text-sm text-ink">{children}</dd>
    </div>
  );
}

interface TimestampDetailProps {
  readonly iso: string;
  readonly actor: string | undefined;
  readonly note?: string | undefined;
}

function TimestampDetail({ iso, actor, note }: TimestampDetailProps) {
  return (
    <div className="flex flex-col gap-0.5">
      <time dateTime={iso} title={formatFullTimestamp(iso)} className="text-xs">
        {formatTimeAgo(iso)}
      </time>
      {actor && (
        <span className="inline-flex items-center gap-1 text-2xs text-ink-3">
          <Bot size={11} aria-hidden="true" />
          <span>
            by <strong className="font-semibold text-ink-2">{actor}</strong>
          </span>
        </span>
      )}
      {note && <span className="text-2xs text-ink-3">{note}</span>}
    </div>
  );
}

function LabelsValue({ labels }: { readonly labels: readonly string[] | undefined }) {
  if (!labels || labels.length === 0) return "\u2014";
  return (
    <span className="flex flex-wrap gap-1">
      {labels.map((label) => (
        <span
          key={label}
          className="rounded-pill bg-paper-2 px-2 py-0.5 text-2xs font-medium text-ink-2"
        >
          #{label}
        </span>
      ))}
    </span>
  );
}

function TimeSpentValue({
  spentMs,
  isInProgress,
}: {
  readonly spentMs: number | undefined;
  readonly isInProgress: boolean;
}) {
  if (spentMs === undefined) return "\u2014";
  return (
    <span className="font-mono text-xs font-semibold text-ink">
      {formatDuration(spentMs)}
      {isInProgress ? " (in progress)" : ""}
    </span>
  );
}

function getStartedNote(timing: ReturnType<typeof getTaskTiming>): string | undefined {
  return timing.leadTimeMs !== undefined && timing.leadTimeMs > 0
    ? `Started ${formatDuration(timing.leadTimeMs)} after creation`
    : undefined;
}

function getCompletedNote(timing: ReturnType<typeof getTaskTiming>): string | undefined {
  return timing.spentMs !== undefined
    ? `Completed in ${formatDuration(timing.spentMs)}`
    : undefined;
}

interface ModalMetadataListProps {
  readonly task: Task;
  readonly timing: ReturnType<typeof getTaskTiming>;
  readonly spentMs: number | undefined;
}

export function ModalMetadataList({ task, timing, spentMs }: ModalMetadataListProps) {
  return (
    <dl className="m-0 mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field label="Due date" icon={Calendar}>
        {task.dueDate ? <span className="font-mono">{task.dueDate}</span> : "\u2014"}
      </Field>
      <Field label="Labels" icon={Tag}>
        <LabelsValue labels={task.labels} />
      </Field>
      <Field label="Time spent" icon={Clock}>
        <TimeSpentValue spentMs={spentMs} isInProgress={task.status === "in_progress"} />
      </Field>
      <Field label="Created">
        <TimestampDetail iso={task.createdAt} actor={task.createdBy} />
      </Field>
      <Field label="Started" icon={PlayCircle}>
        {task.startedAt ? (
          <TimestampDetail
            iso={task.startedAt}
            actor={task.startedBy}
            note={getStartedNote(timing)}
          />
        ) : (
          "\u2014"
        )}
      </Field>
      <Field label="Completed" icon={CheckCircle2}>
        {task.completedAt ? (
          <TimestampDetail
            iso={task.completedAt}
            actor={task.completedBy}
            note={getCompletedNote(timing)}
          />
        ) : (
          "\u2014"
        )}
      </Field>
      <Field label="Updated">
        <TimestampDetail iso={task.updatedAt} actor={task.updatedBy} />
      </Field>
    </dl>
  );
}
