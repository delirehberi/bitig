import type { Project, StorageMode } from "@bitig/core";
import { WorkQueuePanel } from "../dashboard/WorkQueuePanel";
import { useTaskBasket } from "../../domain/task-basket";
import { WorkQueuePrompt } from "../dashboard/WorkQueuePrompt";
import { QueueHistory } from "./QueueHistory";

interface QueuePageProps {
  readonly mode: StorageMode;
  /** Projects, for names in key suggestions in the Plan work prompt. */
  readonly projects: readonly Project[];
  /** `/queue?new=1` arrives here: the Plan work prompt takes the cursor. */
  readonly focusOnArrival: boolean;
}

/**
 * Top-level Queue page (#BIT-342): plan work for agents, follow the active queues, and review the
 * finished ones. Queues run on a connected T3 host, so local mode only explains that.
 */
export function QueuePage({ mode, projects, focusOnArrival }: QueuePageProps) {
  const t3Available = mode === "cloudflare";
  const basket = useTaskBasket();

  return (
    <div className="flex flex-col gap-8">
      <h1 className="m-0 font-display text-display font-bold tracking-tight text-ink leading-tight">Queue</h1>

      {t3Available ? (
        <>
          <WorkQueuePrompt
            enabled
            projects={projects}
            focusOnArrival={focusOnArrival}
            initialCodes={focusOnArrival ? basket?.codes : undefined}
            onQueued={basket?.clear}
          />
          <WorkQueuePanel enabled />
          <QueueHistory />
        </>
      ) : (
        <p className="m-0 text-ink-2">Work queues are available in Cloudflare mode with a connected T3 host.</p>
      )}
    </div>
  );
}
