import { Anchor, CheckCircle2, GitCommitHorizontal, ShieldCheck, Tag, UserRound } from "lucide-react";
import { PROJECT_MEMORY_ALL_ROLES, type ProjectMemoryStatus } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { Link } from "../../routing/Link";
import { taskHref } from "../../routing/router";
import { MEMORY_STATUS_LABELS, shortCommitSha } from "./memory-draft";
import type { ProjectMemoryEntryCardProps } from "./ProjectMemoryEntryCard";

const STATUS_BADGE_CLASSES: Readonly<Record<ProjectMemoryStatus, string>> = {
  active: "bg-ok-soft text-ok",
  needs_verify: "bg-accent-soft text-accent-ink",
  superseded: "bg-paper-3 text-ink-3",
};

export function EntryHeading({ entry, roleScopeLabel }: Pick<ProjectMemoryEntryCardProps, "entry" | "roleScopeLabel">) {
  return (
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
  );
}

export function EntryTags({
  entry,
  activeTagFilter,
  onTagClick,
}: Pick<ProjectMemoryEntryCardProps, "entry" | "activeTagFilter" | "onTagClick">) {
  return (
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
  );
}

export function EntryAnchors({ entry }: Pick<ProjectMemoryEntryCardProps, "entry">) {
  return (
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
  );
}

type SourceProps = Pick<ProjectMemoryEntryCardProps, "entry" | "sourceTask" | "sourceRoleLabel" | "onNavigateTask">;

function SourceTaskReference({ sourceTask, onNavigateTask }: Pick<SourceProps, "sourceTask" | "onNavigateTask">) {
  if (!sourceTask) return null;
  if (!sourceTask.hrefCode) return <code className="font-mono text-ink-2">{sourceTask.label}</code>;
  return (
    <Link
      href={taskHref(sourceTask.hrefCode)}
      onClick={onNavigateTask}
      className="font-mono font-semibold text-accent-ink underline hover:opacity-80"
    >
      {sourceTask.label}
    </Link>
  );
}

function EntrySource({ entry, sourceTask, sourceRoleLabel, onNavigateTask }: SourceProps) {
  if (sourceTask === null && sourceRoleLabel === null && entry.sourceCommit === null) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="font-semibold uppercase tracking-wider">Source:</span>
      <SourceTaskReference sourceTask={sourceTask} onNavigateTask={onNavigateTask} />
      {sourceRoleLabel && (
        <span className="inline-flex items-center gap-1 text-ink-2">
          <UserRound size={11} aria-hidden="true" />
          {sourceRoleLabel}
        </span>
      )}
      {entry.sourceCommit && (
        <span className="inline-flex items-center gap-0.5 font-mono text-ink-2" title={entry.sourceCommit}>
          <GitCommitHorizontal size={11} aria-hidden="true" />
          {shortCommitSha(entry.sourceCommit)}
        </span>
      )}
    </span>
  );
}

export function EntryProvenance(props: SourceProps) {
  const { entry } = props;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-ink-3">
      <EntrySource {...props} />
      {entry.verifiedAt && (
        <span className="inline-flex items-center gap-1 text-ok" title={formatFullTimestamp(entry.verifiedAt)}>
          <CheckCircle2 size={11} aria-hidden="true" />
          Verified {formatTimeAgo(entry.verifiedAt)}
        </span>
      )}
      <span title={formatFullTimestamp(entry.updatedAt)}>Updated {formatTimeAgo(entry.updatedAt)}</span>
    </div>
  );
}
