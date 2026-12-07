import { useState, type SyntheticEvent } from "react";
import { MessageSquare, Play, Square, TrendingUp } from "lucide-react";
import { isActiveAgentRunState } from "@bitig/core";
import type { AgentRun, RunLevel, T3ContinueModelOption, T3PendingQuestion, Task } from "@bitig/core";
import { RunLogDrawer } from "../run-log/RunLogDrawer";
import { TaskRunProviderHistory } from "../TaskRunProviderHistory";
import { PendingQuestionsForm, RunUsageRow, T3GitMetadataRow, WaitingSubagentBanner } from "./T3ActiveRunDetails";
import type { WaitingChildDetails } from "./t3-section-helpers";
import { T3FailoverAndStopBanners } from "./T3FailoverBanners";

function ActiveRunControlsRow({
  run,
  isBusy,
  onDispatch,
  onStop,
}: {
  readonly run: AgentRun;
  readonly isBusy: boolean;
  readonly onDispatch: () => void;
  readonly onStop: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-ink-3">
      <span>{run.model}</span>
      {isActiveAgentRunState(run.state) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {run.state === "queued" && (
            <button
              type="button"
              onClick={onDispatch}
              disabled={isBusy}
              className="inline-flex items-center gap-1 rounded-md border border-accent/40 bg-paper px-2.5 py-1 text-2xs font-semibold text-accent-ink hover:bg-accent-soft disabled:opacity-50"
            >
              <Play size={11} aria-hidden="true" />
              Dispatch now
            </button>
          )}
          <button
            type="button"
            onClick={onStop}
            disabled={isBusy}
            className="inline-flex items-center gap-1 rounded-md border border-danger/40 bg-paper px-2.5 py-1 text-2xs font-semibold text-danger hover:bg-danger-soft disabled:opacity-50"
          >
            <Square size={11} aria-hidden="true" />
            {run.state === "queued" ? "Cancel queued run" : "Stop thread"}
          </button>
        </div>
      )}
    </div>
  );
}

export interface T3ExistingRunViewProps {
  readonly task: Task;
  readonly run: AgentRun;
  readonly locationHref: string;
  readonly isBusy: boolean;
  readonly isDone: boolean;
  readonly stopReason: string | undefined;
  readonly resumeNotice: string | null;
  readonly continueOptions: readonly T3ContinueModelOption[];
  readonly selectedContinueKey: string;
  readonly waitingChild: WaitingChildDetails | null;
  readonly pendingRequestId: string | undefined;
  readonly pendingQuestions: readonly T3PendingQuestion[];
  readonly answers: Readonly<Record<string, string>>;
  readonly nextLevelUp: RunLevel | undefined;
  readonly onSelectContinueKey: (key: string) => void;
  readonly onDispatch: () => void;
  readonly onStop: () => void;
  readonly onResumeNow: () => void;
  readonly onContinueOn: (option: T3ContinueModelOption) => void;
  readonly onRetryNextLevel: (levelKey: string) => void;
  readonly onAnswerChange: (questionId: string, value: string) => void;
  readonly onSubmitAnswers: (e: SyntheticEvent<HTMLFormElement>) => void;
}

function RunLogTrigger({ task }: { readonly task: Task }) {
  const [runLogOpen, setRunLogOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setRunLogOpen(true);
        }}
        aria-haspopup="dialog"
        aria-expanded={runLogOpen}
        className="self-start rounded-md border border-rule bg-paper px-2.5 py-1 text-2xs font-medium text-ink-2 transition-colors hover:text-ink"
      >
        Run log
      </button>
      {runLogOpen && (
        <RunLogDrawer
          taskId={task.id}
          checklist={task.checklist}
          onClose={() => {
            setRunLogOpen(false);
          }}
        />
      )}
    </>
  );
}

function NextLevelRetryRow({
  nextLevelUp,
  isBusy,
  isDone,
  onRetry,
}: {
  readonly nextLevelUp: RunLevel;
  readonly isBusy: boolean;
  readonly isDone: boolean;
  readonly onRetry: (levelKey: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
      <button
        type="button"
        onClick={() => {
          onRetry(nextLevelUp.key);
        }}
        disabled={isBusy || isDone}
        className="inline-flex items-center gap-1 rounded-md border border-accent/40 bg-paper px-2.5 py-1 text-2xs font-semibold text-accent-ink hover:bg-accent-soft disabled:opacity-50"
      >
        <TrendingUp size={11} aria-hidden="true" />
        Retry on the next level up ({nextLevelUp.label})
      </button>
    </div>
  );
}

function QueuedRunNotice() {
  return (
    <div
      data-testid="t3-thread-queued"
      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-accent/30 bg-accent-soft px-2.5 py-2 text-xs text-accent-ink"
    >
      <span>
        Queued in D1 while the T3 host is offline or unreachable. It will dispatch once when the host reconnects.
      </span>
    </div>
  );
}

function ApprovalWaitHint() {
  return (
    <p className="m-0 rounded-md border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-2xs text-danger">
      The thread is waiting for a tool approval or input in T3 Code.
    </p>
  );
}

function FollowUpHint() {
  return (
    <p className="m-0 flex items-center gap-1.5 text-2xs text-ink-3">
      <MessageSquare size={12} aria-hidden="true" className="shrink-0" />
      Add a comment to send the agent a follow-up.
    </p>
  );
}

export function T3ExistingRunView(props: T3ExistingRunViewProps) {
  const { run, pendingQuestions, pendingRequestId, nextLevelUp } = props;
  const showPendingForm = pendingQuestions.length > 0 && Boolean(pendingRequestId);
  const showApprovalHint = run.state === "waiting_for_approval" && pendingQuestions.length === 0;
  const showRetryNextLevel = Boolean(nextLevelUp) && !isActiveAgentRunState(run.state);

  return (
    <div className="flex flex-col gap-3">
      <ActiveRunControlsRow run={run} isBusy={props.isBusy} onDispatch={props.onDispatch} onStop={props.onStop} />
      {run.state === "queued" && <QueuedRunNotice />}
      <T3FailoverAndStopBanners
        run={run}
        stopReason={props.stopReason}
        resumeNotice={props.resumeNotice}
        isBusy={props.isBusy}
        isDone={props.isDone}
        continueOptions={props.continueOptions}
        selectedContinueKey={props.selectedContinueKey}
        onSelectContinueKey={props.onSelectContinueKey}
        onResumeNow={props.onResumeNow}
        onContinueOn={props.onContinueOn}
      />
      <T3GitMetadataRow run={run} />
      <RunUsageRow run={run} />
      <RunLogTrigger task={props.task} />
      <TaskRunProviderHistory history={run.providerHistory} />
      <WaitingSubagentBanner run={run} waitingChild={props.waitingChild} locationHref={props.locationHref} />
      {showPendingForm && (
        <PendingQuestionsForm
          pendingQuestions={pendingQuestions}
          answers={props.answers}
          isBusy={props.isBusy}
          onAnswerChange={props.onAnswerChange}
          onSubmit={props.onSubmitAnswers}
        />
      )}
      {showApprovalHint && <ApprovalWaitHint />}
      {showRetryNextLevel && nextLevelUp && (
        <NextLevelRetryRow
          nextLevelUp={nextLevelUp}
          isBusy={props.isBusy}
          isDone={props.isDone}
          onRetry={props.onRetryNextLevel}
        />
      )}
      {run.state !== "offline" && <FollowUpHint />}
    </div>
  );
}
