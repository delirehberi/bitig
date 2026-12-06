import type { AgentRun, Project } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../../domain/time-ago";
import { agentNameForT3 } from "../t3-run-state";
import type { TaskCommentsT3Context } from "../TaskComments";
import { TaskT3Section } from "../TaskT3Section";
import type { TaskDetailPageProps } from "./types";
import type { TaskRunContext } from "./useTaskRunContext";
import { isClosedStatus, runDotClass, runStateLabel } from "./utils";

function RunCard({
  run,
  needsHuman,
  t3,
}: {
  readonly run: AgentRun;
  readonly needsHuman: string | undefined;
  readonly t3: TaskCommentsT3Context | undefined;
}) {
  return (
    <div
      data-testid="rail-agent-run-card"
      className="mb-2 flex flex-col gap-1 rounded-md border border-rule bg-paper-2 p-2.5 text-2xs text-ink-2"
    >
      <strong className="flex items-center gap-1.5 font-semibold text-ink">
        <span
          className={`size-1.5 rounded-full ${runDotClass(run, needsHuman)}`}
          aria-hidden="true"
        />
        {runStateLabel(run, needsHuman)}
      </strong>
      <span>
        {agentNameForT3(t3)}
        {run.model ? ` · ${run.model}` : ""}
      </span>
      <span className="text-ink-3">
        Started{" "}
        <time dateTime={run.startedAt} title={formatFullTimestamp(run.startedAt)}>
          {formatTimeAgo(run.startedAt)}
        </time>
      </span>
    </div>
  );
}

export function RailRunSection({
  page,
  project,
  run,
}: {
  readonly page: TaskDetailPageProps;
  readonly project: Project | undefined;
  readonly run: TaskRunContext;
}) {
  const { task, projects, storage, agentRun, dependencies, onTaskUpdated } = page;
  const { activeRun } = run;
  const hasUnfinishedDependencies = Boolean(
    dependencies?.dependsOn.some((dep) => !isClosedStatus(dep.status)),
  );
  return (
    <div>
      <dt className="mb-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">
        Agent run
      </dt>
      <dd className="m-0">
        {activeRun && <RunCard run={activeRun} needsHuman={task.needsHuman} t3={run.t3} />}
        {storage ? (
          <TaskT3Section
            key={`t3-${task.id}`}
            task={task}
            project={project}
            projects={projects}
            storage={storage}
            initialRun={agentRun}
            hasUnfinishedDependencies={hasUnfinishedDependencies}
            onTaskUpdated={onTaskUpdated}
            onT3ContextChange={run.handleT3ContextChange}
          />
        ) : !activeRun ? (
          <span className="text-xs text-ink-3">No active run</span>
        ) : null}
      </dd>
    </div>
  );
}
