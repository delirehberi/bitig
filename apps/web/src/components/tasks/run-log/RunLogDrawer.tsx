import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { X } from "lucide-react";
import type { ChecklistItem, RunLogEntry } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../../domain/time-ago";
import {
  useConversationRunLog,
  useRunLog,
  type ConversationRunLogTarget,
  type RunLogState,
} from "../../../hooks/useRunLog";
import { groupRunLog, isCollapsibleKind, type RunLogBlock, type RunLogSection } from "./group-run-log";

const ICON_SIZE = 16;
/** How close to the end (px) the log must be scrolled to keep following new entries. */
const FOLLOW_END_THRESHOLD = 48;

export interface RunLogDrawerProps {
  readonly taskId: string;
  readonly checklist: readonly ChecklistItem[] | undefined;
  readonly onClose: () => void;
}

export interface ConversationRunLogDrawerProps {
  readonly thread: ConversationRunLogTarget;
  readonly onClose: () => void;
}

/**
 * The run log (#BIT-286): a task's run transcript in thread order, with a heading per plan step. Mount it only while open;
 * closing it unmounts the hook, which stops every request. A full-screen sheet on small screens,
 * a side panel from `sm` up.
 */
export function RunLogDrawer({ taskId, checklist, onClose }: RunLogDrawerProps) {
  const state = useRunLog(taskId);
  return (
    <RunLogDrawerShell
      state={state}
      checklist={checklist}
      emptyMessage="This task has no run transcript yet."
      onClose={onClose}
    />
  );
}

/**
 * The run log for a conversation thread (#BIT-349). Mount it only while open; closing it unmounts
 * the hook, which stops every request and polling timer.
 */
export function ConversationRunLogDrawer({ thread, onClose }: ConversationRunLogDrawerProps) {
  const state = useConversationRunLog(thread);
  return (
    <RunLogDrawerShell
      state={state}
      checklist={undefined}
      emptyMessage="This conversation has no run transcript yet."
      onClose={onClose}
    />
  );
}

interface RunLogDrawerShellProps {
  readonly state: RunLogState;
  readonly checklist: readonly ChecklistItem[] | undefined;
  readonly emptyMessage: string;
  readonly onClose: () => void;
}

function useEscapeToClose(onClose: () => void) {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);
}

/** Opens the log on its latest entry and follows new ones until the reader scrolls up (#BIT-459). */
function useFollowEnd(entries: readonly RunLogEntry[]): {
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly onScroll: () => void;
} {
  const scrollRef = useRef<HTMLDivElement>(null);
  const isFollowingRef = useRef(true);
  useEffect(() => {
    const element = scrollRef.current;
    if (element && isFollowingRef.current) element.scrollTop = element.scrollHeight;
  }, [entries]);
  function onScroll() {
    const element = scrollRef.current;
    if (!element) return;
    const distanceToEnd = element.scrollHeight - element.scrollTop - element.clientHeight;
    isFollowingRef.current = distanceToEnd <= FOLLOW_END_THRESHOLD;
  }
  return { scrollRef, onScroll };
}

function toggleBlockSet(previous: ReadonlySet<string>, blockKey: string): ReadonlySet<string> {
  const next = new Set(previous);
  if (next.has(blockKey)) next.delete(blockKey);
  else next.add(blockKey);
  return next;
}

function RunLogDrawerShell({ state, checklist, emptyMessage, onClose }: RunLogDrawerShellProps) {
  const { entries, loading, error } = state;
  const sections = useMemo(() => groupRunLog(entries, checklist ?? []), [entries, checklist]);
  const [expandedBlocks, setExpandedBlocks] = useState<ReadonlySet<string>>(() => new Set());
  useEscapeToClose(onClose);
  const { scrollRef, onScroll } = useFollowEnd(entries);

  function toggleBlock(blockKey: string) {
    setExpandedBlocks((previous) => toggleBlockSet(previous, blockKey));
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="run-log-title"
      data-testid="run-log-drawer"
      className="fixed inset-0 z-modal flex flex-col bg-paper sm:inset-y-0 sm:left-auto sm:right-0 sm:w-[min(36rem,100vw)] sm:border-l sm:border-rule sm:shadow-lg"
    >
      <header className="flex items-center justify-between gap-3 border-b border-rule px-4 py-3">
        <h2 id="run-log-title" className="text-sm font-semibold text-ink">
          Run log
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close run log"
          className="text-ink-3 transition-colors hover:text-ink"
        >
          <X size={ICON_SIZE} aria-hidden="true" />
        </button>
      </header>
      <div ref={scrollRef} onScroll={onScroll} className="flex-1 overflow-y-auto px-4 py-3">
        <RunLogBody
          entries={entries}
          sections={sections}
          loading={loading}
          error={error}
          emptyMessage={emptyMessage}
          expandedBlocks={expandedBlocks}
          onToggleBlock={toggleBlock}
        />
      </div>
    </div>
  );
}

interface RunLogBodyProps {
  readonly entries: readonly RunLogEntry[];
  readonly sections: readonly RunLogSection[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly emptyMessage: string;
  readonly expandedBlocks: ReadonlySet<string>;
  readonly onToggleBlock: (blockKey: string) => void;
}

function RunLogBody({
  entries,
  sections,
  loading,
  error,
  emptyMessage,
  expandedBlocks,
  onToggleBlock,
}: RunLogBodyProps) {
  if (error !== null && entries.length === 0) {
    return (
      <p role="alert" className="text-xs text-danger">
        {error}
      </p>
    );
  }
  if (loading && entries.length === 0) {
    return (
      <p role="status" className="text-xs text-ink-3">
        Loading the run log…
      </p>
    );
  }
  if (entries.length === 0) {
    return <p className="text-xs text-ink-3">{emptyMessage}</p>;
  }
  return (
    <div className="flex flex-col gap-5">
      {sections.map((section) => (
        <section key={section.key} aria-label={section.title} className="flex flex-col gap-2">
          <h3 className="text-xs font-semibold text-ink-2">{section.title}</h3>
          {section.blocks.map((block) => (
            <RunLogBlockView
              key={block.key}
              block={block}
              expanded={expandedBlocks.has(`${section.key}:${block.key}`)}
              onToggle={() => {
                onToggleBlock(`${section.key}:${block.key}`);
              }}
            />
          ))}
        </section>
      ))}
    </div>
  );
}

interface RunLogBlockViewProps {
  readonly block: RunLogBlock;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}

function RunLogBlockView({ block, expanded, onToggle }: RunLogBlockViewProps) {
  const [first] = block.entries;
  if (!first) return null;
  if (!isCollapsibleKind(first.kind)) {
    return (
      <ul className="flex flex-col gap-2">
        {block.entries.map((entry) => (
          <RunLogEntryView key={entry.position} entry={entry} />
        ))}
      </ul>
    );
  }
  const detailsId = `run-log-block-${block.key}`;
  return (
    <div className="rounded-md border border-rule bg-paper-2 text-xs text-ink-2">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        aria-controls={detailsId}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
      >
        <span>{block.title}</span>
        <span aria-hidden="true" className="text-ink-3">
          {expanded ? "Hide" : "Show"}
        </span>
      </button>
      {expanded && (
        <ul id={detailsId} className="flex flex-col gap-2 border-t border-rule px-3 py-2">
          {block.entries.map((entry) => (
            <RunLogEntryView key={entry.position} entry={entry} />
          ))}
        </ul>
      )}
    </div>
  );
}

function RunLogEntryView({ entry }: { readonly entry: RunLogEntry }) {
  const now = new Date();
  return (
    <li className="flex flex-col gap-1 text-xs text-ink-2">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="font-medium text-ink">{entry.label}</span>
        <time dateTime={entry.at} title={formatFullTimestamp(entry.at)} className="text-ink-3">
          {formatTimeAgo(entry.at, now)}
        </time>
      </div>
      {entry.text !== undefined && (
        <pre className="whitespace-pre-wrap break-words font-sans text-ink-2">{entry.text}</pre>
      )}
    </li>
  );
}
