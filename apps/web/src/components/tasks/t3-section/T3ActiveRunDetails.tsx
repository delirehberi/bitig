import type { SyntheticEvent } from "react";
import { ExternalLink, GitBranch, Send } from "lucide-react";
import { isActiveAgentRunState, T3PullRequestUrlSchema, T3_SHORT_SHA_LENGTH } from "@bitig/core";
import type { AgentRun, T3ContinueModelOption, T3PendingQuestion } from "@bitig/core";
import { Link } from "../../../routing/Link";
import { taskHref } from "../../../routing/router";
import { formatRunElapsed } from "../t3-run-usage";
import { formatContinueOptionLabel, selectionKey, type WaitingChildDetails } from "./t3-section-helpers";

/**
 * Elapsed time for a finished run (#BIT-163). Shows "not reported" when T3 gave no timing, and nothing
 * while the run is still active.
 */
export function RunUsageRow({ run }: { readonly run: AgentRun }) {
  if (isActiveAgentRunState(run.state)) return null;
  return (
    <div
      data-testid="t3-run-usage"
      className="flex flex-wrap items-center gap-2 rounded-md border border-rule bg-paper px-2.5 py-1.5 text-2xs text-ink-2"
    >
      <span>
        Elapsed{" "}
        <span className="font-mono text-ink">
          {run.elapsedMs !== undefined ? formatRunElapsed(run.elapsedMs) : "not reported"}
        </span>
      </span>
    </div>
  );
}

export function T3GitMetadataRow({ run }: { readonly run: AgentRun }) {
  const safeUrls = [...new Set(run.pullRequestUrls ?? [])].filter(
    (url) => T3PullRequestUrlSchema.safeParse(url).success,
  );
  if (!run.branch && !run.headSha && !run.diffStat && safeUrls.length === 0) return null;

  return (
    <div
      data-testid="t3-git-metadata"
      className="flex flex-wrap items-center gap-2 rounded-md border border-rule bg-paper px-2.5 py-1.5 text-2xs text-ink-2"
    >
      {run.branch && (
        <span className="inline-flex items-center gap-1 rounded bg-paper-2 px-1.5 py-0.5 font-mono font-medium text-ink break-all">
          <GitBranch size={12} aria-hidden="true" className="shrink-0 text-accent-ink" />
          {run.branch}
        </span>
      )}
      {run.headSha && (
        <code
          title={run.headSha}
          className="inline-flex items-center gap-1 rounded bg-paper-2 px-1.5 py-0.5 font-mono text-ink-2"
        >
          {run.headSha.slice(0, T3_SHORT_SHA_LENGTH)}
        </code>
      )}
      {run.diffStat && (
        <span
          title="Tracked changes in the working tree or latest task commit; excludes untracked files"
          className="inline-flex items-center gap-1 rounded bg-paper-2 px-1.5 py-0.5 font-mono text-ink-2"
        >
          {run.diffStat.filesChanged} files changed · +{run.diffStat.insertions} / −{run.diffStat.deletions}
        </span>
      )}
      {safeUrls.map((url) => (
        <a
          key={url}
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded bg-accent-soft px-1.5 py-0.5 font-medium text-accent-ink hover:underline break-all"
        >
          {url}
          <ExternalLink size={11} aria-hidden="true" />
        </a>
      ))}
    </div>
  );
}

function resolveWaitingTarget(
  waitingTaskId: string,
  matchedChild: WaitingChildDetails | undefined,
): { readonly targetRef: string; readonly displayCode: string } {
  if (!matchedChild) return { targetRef: waitingTaskId, displayCode: waitingTaskId };
  return {
    targetRef: matchedChild.code ?? waitingTaskId,
    displayCode: matchedChild.code ? `#${matchedChild.code}` : waitingTaskId,
  };
}

export function WaitingSubagentBanner({
  run,
  waitingChild,
  locationHref,
}: {
  readonly run: AgentRun;
  readonly waitingChild: WaitingChildDetails | null;
  readonly locationHref: string;
}) {
  const waitingTaskId = run.state === "waiting_subagent" ? run.waitingForTaskId : undefined;
  if (!waitingTaskId) return null;
  const matchedChild = waitingChild?.taskId === waitingTaskId ? waitingChild : undefined;
  const { targetRef, displayCode } = resolveWaitingTarget(waitingTaskId, matchedChild);

  return (
    <div
      data-testid="t3-thread-waiting-subagent"
      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-accent/30 bg-accent-soft px-2.5 py-2 text-xs text-accent-ink"
    >
      <span className="flex flex-wrap items-baseline gap-1.5">
        <span>Waiting for subagent task</span>
        <Link
          href={taskHref(targetRef, locationHref)}
          className="inline-flex items-baseline gap-1 font-semibold underline"
        >
          <span className="font-mono">{displayCode}</span>
          {matchedChild?.title && <span>{matchedChild.title}</span>}
        </Link>
      </span>
    </div>
  );
}

function PendingQuestionSelect({
  inputId,
  options,
  value,
  onChange,
}: {
  readonly inputId: string;
  readonly options: NonNullable<T3PendingQuestion["options"]>;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  return (
    <select
      id={inputId}
      value={value}
      onChange={(e) => {
        onChange(e.target.value);
      }}
      required
      className="rounded-md border border-rule bg-paper px-2.5 py-1.5 text-xs text-ink"
    >
      <option value="">Select an answer…</option>
      {options.map((opt) => (
        <option key={opt.label} value={opt.label}>
          {opt.label}
          {opt.description ? ` — ${opt.description}` : ""}
        </option>
      ))}
    </select>
  );
}

function PendingQuestionField({
  question,
  value,
  onChange,
}: {
  readonly question: T3PendingQuestion;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const inputId = `t3-pending-q-${question.id}`;
  const options = question.options && question.options.length > 0 ? question.options : null;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={inputId} className="text-xs font-medium text-ink">
        {question.header ? `${question.header}: ` : ""}
        {question.question}
      </label>
      {options ? (
        <PendingQuestionSelect inputId={inputId} options={options} value={value} onChange={onChange} />
      ) : (
        <input
          id={inputId}
          type="text"
          required
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
          }}
          placeholder="Type your response…"
          className="rounded-md border border-rule bg-paper px-2.5 py-1.5 text-xs text-ink"
        />
      )}
    </div>
  );
}

export function PendingQuestionsForm({
  pendingQuestions,
  answers,
  isBusy,
  onAnswerChange,
  onSubmit,
}: {
  readonly pendingQuestions: readonly T3PendingQuestion[];
  readonly answers: Readonly<Record<string, string>>;
  readonly isBusy: boolean;
  readonly onAnswerChange: (questionId: string, value: string) => void;
  readonly onSubmit: (e: SyntheticEvent<HTMLFormElement>) => void;
}) {
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2.5 rounded-md border border-danger/30 bg-paper p-3">
      <p className="m-0 text-xs font-semibold text-danger">T3 thread is waiting for your input:</p>
      {pendingQuestions.map((q) => (
        <PendingQuestionField
          key={q.id}
          question={q}
          value={answers[q.id] ?? ""}
          onChange={(val) => {
            onAnswerChange(q.id, val);
          }}
        />
      ))}
      <div className="flex justify-end">
        <button
          type="submit"
          disabled={isBusy}
          className="inline-flex items-center gap-1 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper hover:bg-accent-ink disabled:opacity-50"
        >
          <Send size={12} aria-hidden="true" />
          Submit answer
        </button>
      </div>
    </form>
  );
}

export function ContinueOnControls({
  continueOptions,
  selectedOption,
  isBusy,
  onSelectKey,
  onContinue,
}: {
  readonly continueOptions: readonly T3ContinueModelOption[];
  readonly selectedOption: T3ContinueModelOption;
  readonly isBusy: boolean;
  readonly onSelectKey: (key: string) => void;
  readonly onContinue: (option: T3ContinueModelOption) => void;
}) {
  return (
    <div data-testid="t3-continue-on-controls" className="flex flex-wrap items-center gap-1.5">
      <label htmlFor="t3-continue-model" className="sr-only">
        Continue on model
      </label>
      <select
        id="t3-continue-model"
        aria-label="Continue on model"
        value={selectionKey(selectedOption)}
        onChange={(e) => {
          onSelectKey(e.target.value);
        }}
        disabled={isBusy}
        className="rounded-md border border-rule bg-paper px-2 py-1 text-2xs text-ink"
      >
        {continueOptions.map((option) => {
          const key = selectionKey(option);
          return (
            <option key={key} value={key}>
              {formatContinueOptionLabel(option)}
            </option>
          );
        })}
      </select>
      <button
        type="button"
        onClick={() => {
          onContinue(selectedOption);
        }}
        disabled={isBusy}
        className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2.5 py-1 text-2xs font-semibold text-ink hover:bg-paper-3 disabled:opacity-50"
      >
        Continue on {selectedOption.model}
      </button>
    </div>
  );
}
