import type { RunLevel, T3ModelCapability } from "@bitig/core";
import { Link } from "../../routing/Link";
import type { WorkQueuePlanRow } from "../../services/work-queue";
import { WorkQueueRunControls } from "./WorkQueueRunControls";
import { describeRowStatus, type RowOverrideDraft } from "./work-queue-model";

const SECONDARY_BUTTON =
  "inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs font-semibold text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink disabled:opacity-50 focus-visible:outline-focus";

function statusTone(row: WorkQueuePlanRow): string {
  if (row.queueable) return "bg-ok-soft text-ok";
  if (row.classification === "needs_approval") return "bg-accent-soft text-accent-ink";
  if (row.classification === "not_found" || row.classification === "dependency_cycle") {
    return "bg-danger-soft text-danger";
  }
  return "bg-paper-3 text-ink-2";
}

interface PlanRowActionsProps {
  readonly row: WorkQueuePlanRow;
  readonly approved: boolean;
  readonly busy: boolean;
  readonly projectsLink: string;
  readonly onToggleApproval: (code: string, approved: boolean) => void;
  readonly onReplaceCode: (from: string, to: string) => void;
  readonly onAddCodes: (codes: readonly string[]) => void;
}

function PlanRowRelatedButtons({
  row,
  busy,
  onReplaceCode,
  onAddCodes,
}: Pick<PlanRowActionsProps, "row" | "busy" | "onReplaceCode" | "onAddCodes">) {
  const parent = row.classification === "unlisted_parent" ? row.related?.[0] : undefined;
  const missing = row.classification === "waits_on_unqueued_task" ? (row.related ?? []) : [];
  return (
    <>
      {parent && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            onReplaceCode(row.code, parent);
          }}
          className={SECONDARY_BUTTON}
        >
          Queue {parent} instead
        </button>
      )}
      {missing.length > 0 && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            onAddCodes(missing);
          }}
          className={SECONDARY_BUTTON}
        >
          Add {missing.join(", ")}
        </button>
      )}
    </>
  );
}

function PlanRowActions(props: PlanRowActionsProps) {
  const { row, approved, busy, projectsLink, onToggleApproval } = props;
  const canApprove = row.classification === "needs_approval" && row.taskId !== undefined;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canApprove && (
        <label className="inline-flex items-center gap-2 text-xs font-semibold text-ink-2">
          <input
            type="checkbox"
            checked={approved}
            disabled={busy}
            onChange={(e) => {
              onToggleApproval(row.code, e.target.checked);
            }}
          />
          Approve {row.code}
        </label>
      )}
      <PlanRowRelatedButtons {...props} />
      {row.classification === "project_not_connected" && (
        <Link href={projectsLink} className="text-xs font-semibold text-accent-ink hover:underline">
          Map it in Projects
        </Link>
      )}
    </div>
  );
}

interface WorkQueuePlanRowItemProps {
  readonly row: WorkQueuePlanRow;
  readonly levels: readonly RunLevel[];
  readonly capabilities: readonly T3ModelCapability[];
  readonly draft: RowOverrideDraft | undefined;
  readonly approved: boolean;
  readonly busy: boolean;
  readonly projectsLink: string;
  readonly onToggleApproval: (code: string, approved: boolean) => void;
  readonly onReplaceCode: (from: string, to: string) => void;
  readonly onAddCodes: (codes: readonly string[]) => void;
  readonly onChangeDraft: (code: string, draft: RowOverrideDraft) => void;
}

export function WorkQueuePlanRowItem(props: WorkQueuePlanRowItemProps) {
  const { row } = props;
  return (
    <li
      aria-label={row.title ? `${row.code} ${row.title}` : row.code}
      className="flex flex-col gap-2 rounded-md border border-rule bg-paper-2 p-3"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-mono text-xs font-semibold text-ink">{row.code}</span>
        {row.title && <span className="min-w-0 break-words text-sm text-ink">{row.title}</span>}
        {row.isUmbrella && <span className="text-2xs text-ink-3">umbrella</span>}
        <span className={`rounded-pill px-2 py-0.5 text-2xs font-semibold ${statusTone(row)}`}>
          {describeRowStatus(row)}
        </span>
      </div>
      <WorkQueueRunControls
        row={row}
        levels={props.levels}
        capabilities={props.capabilities}
        draft={props.draft}
        busy={props.busy}
        onChange={(nextDraft) => {
          props.onChangeDraft(row.code, nextDraft);
        }}
      />
      <PlanRowActions
        row={row}
        approved={props.approved}
        busy={props.busy}
        projectsLink={props.projectsLink}
        onToggleApproval={props.onToggleApproval}
        onReplaceCode={props.onReplaceCode}
        onAddCodes={props.onAddCodes}
      />
    </li>
  );
}
