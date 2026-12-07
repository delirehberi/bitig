import type { AgentRun, T3ContinueModelOption } from "@bitig/core";
import { describeRunFailover } from "../run-failover-labels";
import { TaskRunBanner, type TaskRunBannerAction } from "../TaskRunBanner";
import { ContinueOnControls } from "./T3ActiveRunDetails";
import { selectionKey } from "./t3-section-helpers";

function resolveContinueOption(
  options: readonly T3ContinueModelOption[],
  selectedKey: string,
): T3ContinueModelOption | undefined {
  return (
    options.find((option) => selectionKey(option) === selectedKey) ??
    options.find((option) => option.available) ??
    options[0]
  );
}

interface T3FailoverAndStopBannersProps {
  readonly run: AgentRun;
  readonly stopReason: string | undefined;
  readonly resumeNotice: string | null;
  readonly isBusy: boolean;
  readonly isDone: boolean;
  readonly continueOptions: readonly T3ContinueModelOption[];
  readonly selectedContinueKey: string;
  readonly onSelectContinueKey: (key: string) => void;
  readonly onResumeNow: () => void;
  readonly onContinueOn: (option: T3ContinueModelOption) => void;
}

function buildLimitedActions({
  run,
  isBusy,
  isDone,
  onResumeNow,
}: {
  readonly run: AgentRun;
  readonly isBusy: boolean;
  readonly isDone: boolean;
  readonly onResumeNow: () => void;
}): { readonly showLimitedActions: boolean; readonly limitedActions: TaskRunBannerAction[] | undefined } {
  const isLeasingFailover = Boolean(run.providerHistory?.at(-1)?.leasing);
  const showLimitedActions = run.state === "limited" && !isLeasingFailover;
  const limitedActions: TaskRunBannerAction[] | undefined = showLimitedActions
    ? [{ id: "resume-now", label: "Resume now", variant: "primary", onClick: onResumeNow, disabled: isBusy || isDone }]
    : undefined;
  return { showLimitedActions, limitedActions };
}

function buildContinueNode({
  run,
  isBusy,
  isDone,
  continueOptions,
  selectedContinueKey,
  onSelectContinueKey,
  onContinueOn,
}: {
  readonly run: AgentRun;
  readonly isBusy: boolean;
  readonly isDone: boolean;
  readonly continueOptions: readonly T3ContinueModelOption[];
  readonly selectedContinueKey: string;
  readonly onSelectContinueKey: (key: string) => void;
  readonly onContinueOn: (option: T3ContinueModelOption) => void;
}) {
  const isFailedOrStopped = run.state === "failed" || run.state === "stopped";
  const canContinueOn = !isDone && (run.state === "limited" || isFailedOrStopped);
  const selectedContinueOption = canContinueOn
    ? resolveContinueOption(continueOptions, selectedContinueKey)
    : undefined;
  if (!selectedContinueOption) return null;
  return (
    <ContinueOnControls
      continueOptions={continueOptions}
      selectedOption={selectedContinueOption}
      isBusy={isBusy}
      onSelectKey={onSelectContinueKey}
      onContinue={onContinueOn}
    />
  );
}

export function T3FailoverAndStopBanners({
  run,
  stopReason,
  resumeNotice,
  isBusy,
  isDone,
  continueOptions,
  selectedContinueKey,
  onSelectContinueKey,
  onResumeNow,
  onContinueOn,
}: T3FailoverAndStopBannersProps) {
  const failoverSummary = describeRunFailover(run);
  const isFailedOrStopped = run.state === "failed" || run.state === "stopped";
  const { showLimitedActions, limitedActions } = buildLimitedActions({ run, isBusy, isDone, onResumeNow });
  const continueNode = buildContinueNode({
    run,
    isBusy,
    isDone,
    continueOptions,
    selectedContinueKey,
    onSelectContinueKey,
    onContinueOn,
  });

  return (
    <>
      {failoverSummary && (
        <TaskRunBanner
          testId="t3-failover-banner"
          tone={failoverSummary.bannerTone}
          title={failoverSummary.bannerTitle}
          message={resumeNotice ?? failoverSummary.bannerMessage}
          actions={limitedActions}
        >
          {showLimitedActions ? continueNode : null}
        </TaskRunBanner>
      )}
      {isFailedOrStopped && stopReason && (
        <TaskRunBanner testId="t3-thread-stop-reason" tone="danger" title={stopReason}>
          {continueNode}
        </TaskRunBanner>
      )}
      {isFailedOrStopped && !stopReason && continueNode && (
        <TaskRunBanner
          testId="t3-continue-banner"
          tone="info"
          title="Continue on another model"
          message="Pick a confirmed model at the same level or above to continue this run."
        >
          {continueNode}
        </TaskRunBanner>
      )}
    </>
  );
}
