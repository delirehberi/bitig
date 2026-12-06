import { agentNameForT3 } from "../t3-run-state";
import { runLastActivityAt } from "../task-run-liveness";
import { TaskRunActivityRow } from "../TaskRunActivityRow";
import { buildTimelineItems } from "../timeline/items";
import { TimelineList } from "../timeline/TimelineList";
import { DescriptionMessage } from "./DescriptionMessage";
import { DOCK_CLASS, THREAD_CLASS, type ThreadProps } from "./thread";

/** The thread without storage: no comments, checkpoints or composer. */
export function StaticThread(props: ThreadProps) {
  const { task, run, needsHumanClearedAt } = props;
  const { activeRun } = run;
  const agentName = agentNameForT3(run.t3);
  const lastActivityAt = runLastActivityAt({
    run: activeRun,
    threadUpdatedAt: run.threadUpdatedAt,
    taskUpdatedAt: task.updatedAt,
  });
  const items = buildTimelineItems({
    task,
    comments: [],
    checkpoints: [],
    run: activeRun,
    agentName,
    needsHumanClearedAt,
  });
  return (
    <>
      <div data-testid="task-thread" className={THREAD_CLASS}>
        <DescriptionMessage {...props} />
        <TaskRunActivityRow
          run={activeRun}
          agentName={agentName}
          waitingForCode={run.waitingForCode}
          lastActivityAt={lastActivityAt}
          now={run.now}
        />
        <TimelineList
          items={items}
          task={task}
          agentName={agentName}
          isWaitingForHuman={run.isWaitingForHuman}
          run={activeRun}
          projectNotificationLevel={props.projectNotificationLevel}
          onNotificationLevelChange={props.onNotificationLevelChange}
        />
      </div>
      <div data-testid="task-dock" className={DOCK_CLASS}>
        {props.actionRow}
      </div>
    </>
  );
}
