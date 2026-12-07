import {
  AlertTriangle,
  Anchor,
  CheckCircle2,
  GitCommitHorizontal,
  Pencil,
  ShieldCheck,
  Tag,
  Trash2,
  UserRound,
} from "lucide-react";
import {
  PROJECT_MEMORY_ALL_ROLES,
  type ProjectMemoryEntry,
  type ProjectMemoryStatus,
} from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { Link } from "../../routing/Link";
import { taskHref } from "../../routing/router";
import {
  MEMORY_STATUS_LABELS,
  shortCommitSha,
  type ResolvedSourceTask,
} from "./memory-draft";

const ICON_SIZE = 12;
const ACTION_CLASS =
  "inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs font-semibold text-ink-2 hover:bg-paper-2 disabled:opacity-50";
const DANGER_ACTION_CLASS =
  "inline-flex items-center gap-1 rounded-md border border-danger/40 bg-paper px-2 py-1 text-2xs font-semibold text-danger hover:bg-danger-soft disabled:opacity-50";

const STATUS_BADGE_CLASSES: Readonly<Record<ProjectMemoryStatus, string>> = {
  active: "bg-ok-soft text-ok",
  needs_verify: "bg-accent-soft text-accent-ink",
  superseded: "bg-paper-3 text-ink-3",
};

export interface ProjectMemoryEntryCardProps {
  readonly entry: ProjectMemoryEntry;
  readonly canEdit: boolean;
  readonly isBusy: boolean;
  readonly isConfirmingDelete: boolean;
  readonly sourceTask: ResolvedSourceTask | null;
  readonly sourceRoleLabel: string | null;
  readonly roleScopeLabel: string;
  readonly activeTagFilter: string;
  readonly onTagClick: (tag: string) => void;
  readonly onEdit: (entry: ProjectMemoryEntry) => void;
  readonly onVerify: (entry: ProjectMemoryEntry) => void;
  readonly onRequestDelete: (entry: ProjectMemoryEntry) => void;
  readonly onCancelDelete: () => void;
  readonly onConfirmDelete: (entry: ProjectMemoryEntry) => void;
  readonly onOpenContradiction: (entry: ProjectMemoryEntry) => void;
  readonly onNavigateTask?: (() => void) | undefined;
}

export function ProjectMemoryEntryCard({
  entry,
  canEdit,
  isBusy,
  isConfirmingDelete,
  sourceTask,
  sourceRoleLabel,
  roleScopeLabel,
  activeTagFilter,
  onTagClick,
  onEdit,
  onVerify,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
  onOpenContradiction,
  onNavigateTask,
}: ProjectMemoryEntryCardProps) {
  const isSuperseded = entry.status === "superseded";
  const canVerify = canEdit && !isSuperseded && (entry.status === "needs_verify" || entry.verifiedAt === null);
  const hasSource = sourceTask !== null || sourceRoleLabel !== null || entry.sourceCommit !== null;

  return (
    <article
      className={`flex flex-col gap-2 rounded-md border p-3 ${
        entry.contradiction
          ? "border-danger/40 bg-paper-2"
          : isSuperseded
            ? "border-rule bg-paper-2/60 opacity-80"
            : "border-rule bg-paper-2"
      }`}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <h4 className="m-0 text-sm font-semibold text-ink">{entry.title}</h4>
        <span
          className={`rounded-pill px-2 py-0.5 text-2xs font-semibold uppercase tracking-wider ${
            STATUS_BADGE_CLASSES[entry.status]
          }`}
        >
          {MEMORY_STATUS_LABELS[entry.status]}
        </span>
        {entry.authoritative === true && (
          <span
            className="inline-flex items-center gap-1 rounded-pill border border-accent/40 bg-accent-soft px-2 py-0.5 text-2xs font-semibold text-accent-ink"
            title="Human-edited entry: the curator will never overwrite this entry"
          >
            <ShieldCheck size={11} aria-hidden="true" />
            Authoritative
          </span>
        )}
        {entry.roleScope !== PROJECT_MEMORY_ALL_ROLES && (
          <span className="rounded-pill bg-paper-3 px-2 py-0.5 text-2xs font-medium text-ink-2">
            Scope: {roleScopeLabel}
          </span>
        )}
      </div>

      <p className="m-0 whitespace-pre-wrap text-xs leading-relaxed text-ink-2">{entry.body}</p>

      {entry.tags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1" aria-label="Entry tags">
          {entry.tags.map((tag) => {
            const isSelected = activeTagFilter.toLowerCase() === tag.toLowerCase();
            return (
              <button
                key={tag}
                type="button"
                onClick={() => {
                  onTagClick(isSelected ? "" : tag);
                }}
                aria-pressed={isSelected}
                className={`inline-flex items-center gap-1 rounded-pill border px-2 py-0.5 text-2xs font-medium transition-colors ${
                  isSelected
                    ? "border-accent bg-accent-soft text-accent-ink"
                    : "border-rule bg-paper text-ink-2 hover:text-ink"
                }`}
              >
                <Tag size={10} aria-hidden="true" />
                {tag}
              </button>
            );
          })}
        </div>
      )}

      {entry.anchors.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" aria-label="File anchors">
          <span className="inline-flex items-center gap-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">
            <Anchor size={11} aria-hidden="true" />
            Anchors
          </span>
          {entry.anchors.map((anchor) => (
            <code
              key={anchor}
              className="rounded-sm border border-rule bg-paper px-1.5 py-0.5 font-mono text-2xs text-ink-2"
            >
              {anchor}
            </code>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-ink-3">
        {hasSource && (
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="font-semibold uppercase tracking-wider">Source:</span>
            {sourceTask && (
              sourceTask.hrefCode ? (
                <Link
                  href={taskHref(sourceTask.hrefCode)}
                  onClick={onNavigateTask}
                  className="font-mono font-semibold text-accent-ink underline hover:opacity-80"
                >
                  {sourceTask.label}
                </Link>
              ) : (
                <code className="font-mono text-ink-2">{sourceTask.label}</code>
              )
            )}
            {sourceRoleLabel && (
              <span className="inline-flex items-center gap-1 text-ink-2">
                <UserRound size={11} aria-hidden="true" />
                {sourceRoleLabel}
              </span>
            )}
            {entry.sourceCommit && (
              <span
                className="inline-flex items-center gap-0.5 font-mono text-ink-2"
                title={entry.sourceCommit}
              >
                <GitCommitHorizontal size={11} aria-hidden="true" />
                {shortCommitSha(entry.sourceCommit)}
              </span>
            )}
          </span>
        )}
        {entry.verifiedAt && (
          <span className="inline-flex items-center gap-1 text-ok" title={formatFullTimestamp(entry.verifiedAt)}>
            <CheckCircle2 size={11} aria-hidden="true" />
            Verified {formatTimeAgo(entry.verifiedAt)}
          </span>
        )}
        <span title={formatFullTimestamp(entry.updatedAt)}>Updated {formatTimeAgo(entry.updatedAt)}</span>
      </div>

      {entry.contradiction && (
        <div className="flex flex-col gap-1.5 rounded-md border border-danger/35 bg-danger-soft p-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 font-semibold text-danger">
              <AlertTriangle size={13} aria-hidden="true" />
              Flagged contradiction
            </span>
            {canEdit && !isSuperseded && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  onOpenContradiction(entry);
                }}
                className="rounded-md bg-accent px-2.5 py-1 text-2xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
              >
                Resolve contradiction
              </button>
            )}
          </div>
          <p className="m-0 text-2xs text-ink-2">{entry.contradiction.reason}</p>
          <p className="m-0 text-2xs text-ink">
            <strong className="font-semibold">Proposed:</strong> {entry.contradiction.proposedTitle}
          </p>
        </div>
      )}

      {canEdit && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {canVerify && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                onVerify(entry);
              }}
              className={ACTION_CLASS}
            >
              <CheckCircle2 size={ICON_SIZE} aria-hidden="true" />
              Mark verified
            </button>
          )}
          {!isSuperseded && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                onEdit(entry);
              }}
              className={ACTION_CLASS}
            >
              <Pencil size={ICON_SIZE} aria-hidden="true" />
              Edit
            </button>
          )}
          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              onRequestDelete(entry);
            }}
            className={DANGER_ACTION_CLASS}
          >
            <Trash2 size={ICON_SIZE} aria-hidden="true" />
            Delete
          </button>
        </div>
      )}

      {isConfirmingDelete && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger/35 bg-paper px-2.5 py-2 text-2xs">
          <span className="text-ink">Delete "{entry.title}"? This removes it from project memory.</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={isBusy}
              onClick={onCancelDelete}
              className={ACTION_CLASS}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                onConfirmDelete(entry);
              }}
              className={DANGER_ACTION_CLASS}
            >
              Confirm delete
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
