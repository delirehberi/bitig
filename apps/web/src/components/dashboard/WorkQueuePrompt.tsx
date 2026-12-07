import { ListPlus } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent } from "react";
import type { Project, RunLevel } from "@bitig/core";
import { useRunProfiles } from "../../domain/run-profiles";
import { Link } from "../../routing/Link";
import { hrefFor } from "../../routing/router";
import { useT3Connected } from "./useT3Connected";
import { useWorkQueuePromptController } from "./useWorkQueuePromptController";
import { WorkQueuePlanPreview } from "./WorkQueuePlanPreview";
import { queuedCodes } from "./work-queue-model";

interface WorkQueuePromptProps {
  /** False outside Cloudflare mode, where there is no worker to plan with. */
  readonly enabled: boolean;
  /** Projects, for names in key suggestions. */
  readonly projects: readonly Project[];
  /** Known T3 connection (tests); the prompt checks it itself otherwise. */
  readonly t3Connected?: boolean | undefined;
  /** Puts the cursor in the prompt once it is shown, e.g. when arriving at `/queue?new=1`. */
  readonly focusOnArrival?: boolean | undefined;
  /** Ticket codes planned once the T3 host is connected, e.g. from the task basket (#BIT-351). */
  readonly initialCodes?: readonly string[] | undefined;
  /** Runs after a queue is confirmed, so the caller can clear the codes it handed over. */
  readonly onQueued?: (() => void) | undefined;
}

export const WORK_QUEUE_PLACEHOLDER = "Start BIT-92 to BIT-102, WOR-1 and KMZ-3";

interface PromptInputFormProps {
  readonly prompt: string;
  readonly focusOnArrival: boolean;
  readonly isBusy: boolean;
  readonly isPlanning: boolean;
  readonly onPromptChange: (value: string) => void;
  readonly onSubmitPrompt: () => void;
}

function PromptInputForm(props: PromptInputFormProps) {
  const { prompt, focusOnArrival, isBusy, isPlanning, onPromptChange, onSubmitPrompt } = props;
  const promptInput = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (focusOnArrival) promptInput.current?.focus();
  }, [focusOnArrival]);

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    onSubmitPrompt();
  }

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmitPrompt();
      }}
    >
      <label htmlFor="work-queue-prompt" className="text-xs font-semibold text-ink-2">
        Which tasks should agents work on?
      </label>
      <textarea
        id="work-queue-prompt"
        ref={promptInput}
        value={prompt}
        rows={2}
        placeholder={WORK_QUEUE_PLACEHOLDER}
        onChange={(e) => {
          onPromptChange(e.target.value);
        }}
        onKeyDown={handleKeyDown}
        aria-describedby="work-queue-hint"
        className="w-full resize-y rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span id="work-queue-hint" className="text-2xs text-ink-3">
          Codes, ranges and lists. Ctrl+Enter or Cmd+Enter plans.
        </span>
        <button
          type="submit"
          disabled={isBusy || prompt.trim().length === 0}
          className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper transition-colors hover:bg-accent-ink disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-focus"
        >
          {isPlanning ? "Planning…" : "Plan"}
        </button>
      </div>
    </form>
  );
}

function ConnectionFallback({ connection }: { readonly connection: "checking" | "disconnected" | "unknown" }) {
  if (connection === "checking") {
    return (
      <p className="m-0 text-sm text-ink-3" role="status">
        Checking the T3 connection…
      </p>
    );
  }
  return (
    <p className="m-0 text-sm text-ink-2">
      {connection === "unknown"
        ? "Could not check the T3 connection. "
        : "Queue tasks for agents once a T3 host is connected. "}
      <Link href={hrefFor({ name: "settings" })} className="font-semibold text-accent-ink hover:underline">
        Connect T3
      </Link>
    </p>
  );
}

interface ConnectedPromptContentProps {
  readonly ctrl: ReturnType<typeof useWorkQueuePromptController>;
  readonly focusOnArrival: boolean;
  readonly projects: readonly Project[];
  readonly levels: readonly RunLevel[];
}

function ConnectedPromptContent({ ctrl, focusOnArrival, projects, levels }: ConnectedPromptContentProps) {
  const isBusy = ctrl.busy !== "idle";
  const queueCount = ctrl.plan ? queuedCodes(ctrl.plan, ctrl.approvals).length : 0;

  return (
    <>
      <PromptInputForm
        prompt={ctrl.prompt}
        focusOnArrival={focusOnArrival}
        isBusy={isBusy}
        isPlanning={ctrl.busy === "planning"}
        onPromptChange={ctrl.setPrompt}
        onSubmitPrompt={() => {
          ctrl.planPrompt(ctrl.prompt);
        }}
      />
      {ctrl.error && (
        <p role="alert" className="m-0 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {ctrl.error}
        </p>
      )}
      {ctrl.notice && (
        <p role="status" className="m-0 rounded-md bg-ok-soft px-3 py-2 text-sm text-ok">
          {ctrl.notice}
        </p>
      )}
      {ctrl.plan && (
        <WorkQueuePlanPreview
          plan={ctrl.plan}
          projects={projects}
          levels={levels}
          capabilities={ctrl.capabilities}
          approvals={ctrl.approvals}
          drafts={ctrl.drafts}
          queueCount={queueCount}
          busy={isBusy}
          onRemoveCode={ctrl.removeCode}
          onPickSuggestion={ctrl.pickSuggestion}
          onReplaceCode={ctrl.replaceRowCode}
          onAddCodes={ctrl.addRowCodes}
          onToggleApproval={ctrl.toggleApproval}
          onToggleApproveAll={ctrl.toggleApproveAll}
          onChangeDraft={ctrl.changeDraft}
          onConfirm={ctrl.confirm}
        />
      )}
    </>
  );
}

/**
 * Dashboard prompt (#BIT-205): free text becomes a plan preview through the worker, and one confirm
 * queues the tasks. The typed text is never cleared by a failure, only by a successful queue.
 */
export function WorkQueuePrompt(props: WorkQueuePromptProps) {
  const { enabled, projects, t3Connected, focusOnArrival = false, initialCodes, onQueued } = props;
  const connection = useT3Connected(enabled, t3Connected);
  const { levels } = useRunProfiles();
  const ctrl = useWorkQueuePromptController({
    isConnected: connection === "connected",
    initialCodes,
    onQueued,
  });

  if (!enabled) return null;

  return (
    <section
      aria-labelledby="work-queue-heading"
      className="flex flex-col gap-4 rounded-lg border border-rule bg-paper p-4 shadow-xs sm:p-6"
    >
      <div className="flex items-center gap-2">
        <ListPlus size={18} className="text-ink-3" aria-hidden="true" />
        <h2 id="work-queue-heading" className="m-0 font-display text-lg font-semibold text-ink">
          Plan work
        </h2>
      </div>

      {connection !== "connected" ? (
        <ConnectionFallback connection={connection} />
      ) : (
        <ConnectedPromptContent ctrl={ctrl} focusOnArrival={focusOnArrival} projects={projects} levels={levels} />
      )}
    </section>
  );
}
