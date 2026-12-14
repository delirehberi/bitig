import {
  AlertTriangle,
  Ban,
  CornerDownRight,
  Hand,
  Kanban,
  List,
  MessageSquareText,
  Plus,
  ShieldQuestionMark,
} from "lucide-react";
import type { HierarchyMode, Project, TaskPriority } from "@bitig/core";
import type { TaskFilterCounts } from "./subtasks-storage";

const ICON_SIZE = 16;
const INACTIVE_CHIP = "border-rule bg-paper-2 text-ink-2 hover:text-ink";
const DASHED_ACTIVE_CHIP = "border-dashed border-rule-strong bg-paper-3 text-ink";
const CHIP_BASE =
  "inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-focus";

export function TasksViewHeader(props: { readonly hasProjects: boolean; readonly onNewTask: () => void }) {
  return (
    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
      <div>
        <h1 className="m-0 font-display text-2xl font-bold tracking-tight text-ink">Tasks</h1>
        <p className="m-0 text-sm text-ink-2">Keep track of your agent and human tasks</p>
      </div>
      <button
        type="button"
        onClick={props.onNewTask}
        disabled={!props.hasProjects}
        title={props.hasProjects ? undefined : "Create a project first"}
        className="inline-flex items-center gap-2 self-start rounded-md bg-accent px-4 py-2 text-sm font-semibold text-paper transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-focus"
      >
        <Plus size={ICON_SIZE} />
        New Task
      </button>
    </div>
  );
}

function FilterDropdowns(props: {
  readonly projects: readonly Project[];
  readonly selectedProjectId: string | undefined;
  readonly onSelectProject: (id: string | undefined) => void;
  readonly priorityFilter: TaskPriority | "";
  readonly onPriorityFilterChange: (value: TaskPriority | "") => void;
}) {
  return (
    <>
      <label className="flex items-center gap-2 text-xs font-semibold text-ink-2">
        <span>Project:</span>
        <select
          value={props.selectedProjectId ?? ""}
          onChange={(e) => {
            props.onSelectProject(e.target.value ? e.target.value : undefined);
          }}
          className="rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink focus-visible:outline-focus"
        >
          <option value="">All Projects ({props.projects.length})</option>
          {props.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 text-xs font-semibold text-ink-2">
        <span>Priority:</span>
        <select
          value={props.priorityFilter}
          onChange={(e) => {
            props.onPriorityFilterChange(e.target.value as TaskPriority | "");
          }}
          className="rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink focus-visible:outline-focus"
        >
          <option value="">All Priorities</option>
          <option value="urgent">Urgent</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
          <option value="trivial">Trivial</option>
        </select>
      </label>
    </>
  );
}

export interface TasksViewToolbarProps {
  readonly projects: readonly Project[];
  readonly selectedProjectId: string | undefined;
  readonly onSelectProject: (id: string | undefined) => void;
  readonly priorityFilter: TaskPriority | "";
  readonly onPriorityFilterChange: (value: TaskPriority | "") => void;
  readonly counts: TaskFilterCounts;
  readonly needsHumanOnly: boolean;
  readonly onToggleNeedsHuman: () => void;
  readonly awaitingApprovalOnly: boolean;
  readonly onToggleAwaitingApproval: () => void;
  readonly feedbackOnly: boolean;
  readonly onToggleFeedbackOnly: () => void;
  readonly blockedOnly: boolean;
  readonly onToggleBlockedOnly: () => void;
  readonly stalledOnly: boolean;
  readonly onToggleStalledOnly: () => void;
  readonly effectiveHierarchyMode: HierarchyMode;
  readonly showSubtasks: boolean;
  readonly onToggleShowSubtasks: () => void;
  readonly viewMode: "board" | "list";
  readonly onViewModeChange: (mode: "board" | "list") => void;
}

function AttentionChips(props: TasksViewToolbarProps) {
  return (
    <>
      <button
        type="button"
        aria-pressed={props.needsHumanOnly}
        onClick={props.onToggleNeedsHuman}
        title="Show only tasks waiting on a person"
        className={`${CHIP_BASE} ${props.needsHumanOnly ? "border-accent/30 bg-accent-soft text-accent-ink" : INACTIVE_CHIP}`}
      >
        <Hand size={14} aria-hidden="true" />
        Needs you ({props.counts.needsHumanCount})
      </button>
      <button
        type="button"
        aria-pressed={props.awaitingApprovalOnly}
        onClick={props.onToggleAwaitingApproval}
        title="Show only tasks an agent or webhook created that wait for your approval"
        className={`${CHIP_BASE} ${props.awaitingApprovalOnly ? DASHED_ACTIVE_CHIP : INACTIVE_CHIP}`}
      >
        <ShieldQuestionMark size={14} aria-hidden="true" />
        Awaiting approval ({props.counts.awaitingApprovalCount})
      </button>
      {props.awaitingApprovalOnly && (
        <button
          type="button"
          aria-pressed={props.feedbackOnly}
          onClick={props.onToggleFeedbackOnly}
          title="Show only feedback submissions waiting for your review"
          className={`${CHIP_BASE} ${props.feedbackOnly ? DASHED_ACTIVE_CHIP : INACTIVE_CHIP}`}
        >
          <MessageSquareText size={14} aria-hidden="true" />
          Feedback ({props.counts.feedbackCount})
        </button>
      )}
    </>
  );
}

function SecondaryChips(props: TasksViewToolbarProps) {
  return (
    <>
      <button
        type="button"
        aria-pressed={props.stalledOnly}
        onClick={props.onToggleStalledOnly}
        title="Show only tasks that are currently stalled"
        className={`${CHIP_BASE} ${props.stalledOnly ? "border-danger/30 bg-danger-soft text-danger" : INACTIVE_CHIP}`}
      >
        <AlertTriangle size={14} aria-hidden="true" />
        Stalled ({props.counts.stalledCount})
      </button>
      <button
        type="button"
        aria-pressed={props.blockedOnly}
        onClick={props.onToggleBlockedOnly}
        title="Show only tasks waiting on unfinished dependencies"
        className={`${CHIP_BASE} ${props.blockedOnly ? "border-danger/30 bg-danger-soft text-danger" : INACTIVE_CHIP}`}
      >
        <Ban size={14} aria-hidden="true" />
        Blocked ({props.counts.blockedCount})
      </button>
      {props.effectiveHierarchyMode === "explicit" && (
        <button
          type="button"
          data-testid="toggle-show-subtasks"
          aria-pressed={props.showSubtasks}
          onClick={props.onToggleShowSubtasks}
          title="Show child tasks of open umbrellas on the board and list"
          className={`${CHIP_BASE} ${props.showSubtasks ? "border-rule-strong bg-paper-3 text-ink" : INACTIVE_CHIP}`}
        >
          <CornerDownRight size={14} aria-hidden="true" />
          Show subtasks
        </button>
      )}
    </>
  );
}

function ViewModeSwitch(props: {
  readonly viewMode: "board" | "list";
  readonly onViewModeChange: (mode: "board" | "list") => void;
}) {
  const active = "bg-paper-2 text-ink shadow-xs";
  const idle = "text-ink-3 hover:text-ink";
  return (
    <div className="flex items-center gap-1 border-l border-rule pl-3">
      <button
        type="button"
        onClick={() => {
          props.onViewModeChange("board");
        }}
        title="Board view"
        aria-label="Board view"
        className={`rounded-md p-1.5 transition-colors ${props.viewMode === "board" ? active : idle}`}
      >
        <Kanban size={ICON_SIZE} />
      </button>
      <button
        type="button"
        onClick={() => {
          props.onViewModeChange("list");
        }}
        title="List view"
        aria-label="List view"
        className={`rounded-md p-1.5 transition-colors ${props.viewMode === "list" ? active : idle}`}
      >
        <List size={ICON_SIZE} />
      </button>
    </div>
  );
}

export function TasksViewToolbar(props: TasksViewToolbarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rule bg-paper p-3 shadow-xs">
      <div className="flex flex-wrap items-center gap-3">
        <FilterDropdowns
          projects={props.projects}
          selectedProjectId={props.selectedProjectId}
          onSelectProject={props.onSelectProject}
          priorityFilter={props.priorityFilter}
          onPriorityFilterChange={props.onPriorityFilterChange}
        />
        <AttentionChips {...props} />
        <SecondaryChips {...props} />
      </div>
      <ViewModeSwitch viewMode={props.viewMode} onViewModeChange={props.onViewModeChange} />
    </div>
  );
}
