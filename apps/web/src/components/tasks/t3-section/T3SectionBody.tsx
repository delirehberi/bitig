import type { AgentRun } from "@bitig/core";
import { AlertTriangle } from "lucide-react";
import { ApprovalGatesSettings } from "../ApprovalGatesSettings";
import { T3LaunchForm } from "./T3LaunchForm";
import { T3ExistingRunView } from "./T3RunPanelBody";
import type { createTaskT3Actions } from "./useTaskT3Actions";
import type { T3RunState, TaskT3SectionProps, useTaskT3DerivedModel } from "./task-t3-section-state";
import { CollapsibleRunProfileSection, T3SectionTopRow } from "./T3SectionHeader";

type T3DerivedModel = ReturnType<typeof useTaskT3DerivedModel>;
type T3Actions = ReturnType<typeof createTaskT3Actions>;

interface T3SectionBodyProps {
  readonly props: TaskT3SectionProps;
  readonly state: T3RunState;
  readonly derived: T3DerivedModel;
  readonly actions: T3Actions;
  readonly locationHref: string;
}

export function T3SectionBody({ props, state, derived, actions, locationHref }: T3SectionBodyProps) {
  return (
    <>
      <T3SectionTopRow
        profile={derived.runProfile?.profile}
        levels={derived.levels}
        run={state.run}
        taskNotificationLevel={props.task.runNotificationLevel}
        projectNotificationLevel={props.project?.runNotificationLevel}
        isBusy={state.isBusy}
        onNotificationLevelChange={props.onNotificationLevelChange}
        onRefresh={() => { void state.refreshRunStatus(); }}
      />

      {state.error && (
        <div role="alert" className="flex items-center gap-1.5 rounded-md border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-xs text-danger">
          <AlertTriangle size={13} aria-hidden="true" />
          <span>{state.error}</span>
        </div>
      )}

      {derived.runProfile && (
        <CollapsibleRunProfileSection
          taskId={props.task.id}
          levels={derived.levels}
          capabilities={derived.capabilities}
          runProfile={derived.runProfile}
          disabled={state.isBusy}
          onChange={derived.handleRunProfileChange}
        />
      )}

      <ApprovalGatesSettings scope={{ kind: "task", id: props.task.id }} />

      {state.run ? (
        <T3ExistingRunBranch
          task={props.task}
          run={state.run}
          state={state}
          derived={derived}
          actions={actions}
          locationHref={locationHref}
        />
      ) : (
        <T3LaunchBranch state={state} derived={derived} actions={actions} />
      )}
    </>
  );
}

interface T3ExistingRunBranchProps {
  readonly task: TaskT3SectionProps["task"];
  readonly run: AgentRun;
  readonly state: T3RunState;
  readonly derived: T3DerivedModel;
  readonly actions: T3Actions;
  readonly locationHref: string;
}

function T3ExistingRunBranch({ task, run, state, derived, actions, locationHref }: T3ExistingRunBranchProps) {
  return (
          <T3ExistingRunView
            task={task}
            run={run}
            locationHref={locationHref}
            isBusy={state.isBusy}
            isDone={derived.isDone}
            stopReason={state.stopReason}
            resumeNotice={state.resumeNotice}
            continueOptions={state.continueOptions}
            selectedContinueKey={state.selectedContinueKey}
            waitingChild={derived.waitingChild}
            pendingRequestId={state.pendingRequestId}
            pendingQuestions={state.pendingQuestions}
            answers={state.answers}
            nextLevelUp={derived.runProfile?.nextLevelUp}
            onSelectContinueKey={state.setSelectedContinueKey}
            onDispatch={() => { void actions.handleDispatchRun(); }}
            onStop={() => { void actions.handleStopRun(); }}
            onResumeNow={() => { void actions.handleResumeNow(); }}
            onContinueOn={(opt) => { void actions.handleContinueOn(opt); }}
            onRetryNextLevel={(key) => { void actions.handleRetryNextLevel(key); }}
            onAnswerChange={(id, val) => { state.setAnswers((prev) => ({ ...prev, [id]: val })); }}
            onSubmitAnswers={(e) => { void actions.handleRespondQuestions(e); }}
          />
  );
}

interface T3LaunchBranchProps {
  readonly state: T3RunState;
  readonly derived: T3DerivedModel;
  readonly actions: T3Actions;
}

function T3LaunchBranch({ state, derived, actions }: T3LaunchBranchProps) {
  const canStart =
    !derived.isLoading &&
    !state.isBusy &&
    !derived.gateReason &&
    !derived.isDone &&
    derived.visibleRootBusyRun === null;

  return (
          <T3LaunchForm
            gateReason={derived.gateReason}
            showSettingsLink={derived.showSettingsLink}
            useWorktree={state.useWorktree}
            selectedRuntimeMode={state.selectedRuntimeMode}
            selectedModelKey={state.selectedModelKey}
            capabilities={derived.capabilities}
            runProfile={derived.runProfile}
            levels={derived.levels}
            visibleRootBusyRun={derived.visibleRootBusyRun}
            canStart={canStart}
            onWorktreeChange={state.setUseWorktree}
            onRuntimeModeChange={state.setSelectedRuntimeMode}
            onSelectModelKey={state.setSelectedModelKey}
            onStart={() => { void actions.handleStartInT3(); }}
          />
  );
}
