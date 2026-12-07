import { ArrowRight, Paperclip } from "lucide-react";
import type { T3ModelSelection } from "@bitig/core";
import { TaskRunControls } from "./TaskRunControls";
import { T3ModelPicker } from "./T3ModelPicker";
import type { TaskCommentsT3Context } from "./t3-run-state";
import type { ComposerFlags } from "./composer-flags";

export function ComposerRouteStrip(props: {
  readonly taskId: string;
  readonly t3: TaskCommentsT3Context | undefined;
  readonly flags: ComposerFlags;
  readonly onSteerChange: (steer: boolean) => void;
  readonly resolvedAgentName: string;
  readonly needsHuman: boolean;
  readonly onResolve: (() => void) | undefined;
}) {
  const { taskId, t3, flags, onSteerChange, resolvedAgentName } = props;
  const toneClass = flags.willReplyToAgent
    ? "border-transparent bg-accent-soft font-semibold text-accent-ink"
    : "border-rule bg-paper-2 text-ink-3";

  return (
    <div
      data-testid="composer-route-strip"
      className={`flex flex-wrap items-center gap-2 border-b px-3 py-1.5 text-2xs ${toneClass}`}
    >
      {t3 && <TaskRunControls taskId={taskId} run={t3.run} steer={flags.willSteer} onSteerChange={onSteerChange} />}
      {flags.willSteer ? (
        <span>Sent directly to the active T3 thread</span>
      ) : flags.willReplyToAgent ? (
        <>
          <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
          <span>Replying to {resolvedAgentName}</span>
        </>
      ) : flags.isAgentWorking ? (
        <>
          <span className="size-1.5 rounded-full bg-accent" aria-hidden="true" />
          <span>{resolvedAgentName} is working. This posts a comment.</span>
        </>
      ) : (
        <span>Comment</span>
      )}
      {props.needsHuman && props.onResolve && (
        <button
          type="button"
          onClick={props.onResolve}
          className="ml-auto font-semibold text-accent-ink underline transition-opacity hover:opacity-80 focus-visible:outline-focus"
        >
          Resolve without reply
        </button>
      )}
    </div>
  );
}

function ComposerModelSwitchControls(props: {
  readonly taskId: string;
  readonly t3: TaskCommentsT3Context | undefined;
  readonly flags: ComposerFlags;
  readonly isSaving: boolean;
  readonly onSelectModel: (selection: T3ModelSelection | null) => void;
  readonly onToggleFreshSession: (value: boolean) => void;
}) {
  if (!props.flags.hasReachableT3Run) return null;
  const disabled = props.isSaving || !props.flags.canSwitch;
  return (
    <>
      {props.flags.showModelPicker && props.t3 && (
        <T3ModelPicker
          idSuffix={`reply-${props.taskId}`}
          keepLabel={`Keep current model (${props.t3.run.model ?? "default model"})`}
          capabilities={props.t3.capabilities}
          value={props.flags.switchSelection}
          onChange={props.onSelectModel}
          disabled={disabled}
        />
      )}
      <label className="inline-flex items-center gap-1.5 text-2xs text-ink-2">
        <input
          type="checkbox"
          checked={props.flags.startFreshSession}
          disabled={disabled}
          onChange={(e) => {
            props.onToggleFreshSession(e.target.checked);
          }}
        />
        <span>Fresh session</span>
      </label>
    </>
  );
}

export function ComposerToolbar(props: {
  readonly taskId: string;
  readonly t3: TaskCommentsT3Context | undefined;
  readonly flags: ComposerFlags;
  readonly onSelectModel: (selection: T3ModelSelection | null) => void;
  readonly onToggleFreshSession: (value: boolean) => void;
  readonly isBusy: boolean;
  readonly isSaving: boolean;
  readonly canSubmit: boolean;
  readonly onTriggerAttach: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 px-2.5 pt-1 pb-2">
      <button
        type="button"
        onClick={props.onTriggerAttach}
        aria-label="Attach file"
        title="Attach file"
        disabled={props.isBusy}
        className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-2xs text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink disabled:opacity-50 focus-visible:outline-focus"
      >
        <Paperclip size={13} aria-hidden="true" />
      </button>
      <ComposerModelSwitchControls
        taskId={props.taskId}
        t3={props.t3}
        flags={props.flags}
        isSaving={props.isSaving}
        onSelectModel={props.onSelectModel}
        onToggleFreshSession={props.onToggleFreshSession}
      />
      <span className="flex-1" />
      <kbd className="hidden font-mono text-2xs text-ink-3 sm:inline">{"\u2318\u21b5"}</kbd>
      <button
        type="submit"
        disabled={!props.canSubmit}
        className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3 py-1.5 text-xs font-semibold text-paper transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-focus"
      >
        {props.isSaving ? "Sending\u2026" : "Send"}
        <ArrowRight size={13} aria-hidden="true" />
      </button>
    </div>
  );
}
