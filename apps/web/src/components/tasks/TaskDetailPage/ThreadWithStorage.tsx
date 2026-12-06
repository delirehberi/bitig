import type { ReactNode } from "react";
import type { StorageProvider } from "@bitig/core";
import { TaskComposer } from "../TaskComments";
import { TaskRunActivityRow } from "../TaskRunActivityRow";
import { TimelineList } from "../timeline/TimelineList";
import { DescriptionMessage } from "./DescriptionMessage";
import { DOCK_CLASS, THREAD_CLASS, type ThreadProps } from "./thread";
import { useTaskThread } from "./useTaskThread";

interface ThreadWithStorageProps extends ThreadProps {
  readonly storage: StorageProvider;
  readonly childrenPanel?: ReactNode;
  readonly onNeedsHumanResolve?: (() => void) | undefined;
}

function ComposerDock({
  thread,
  agentName,
  addComment,
}: {
  readonly thread: ThreadWithStorageProps;
  readonly agentName: string;
  readonly addComment: ReturnType<typeof useTaskThread>["addCommentAndFollow"];
}) {
  const { task, storage, run } = thread;
  return (
    <div data-testid="task-dock" className={DOCK_CLASS}>
      <TaskComposer
        key={task.id}
        taskId={task.id}
        addComment={addComment}
        storage={storage}
        t3={run.t3}
        needsHuman={task.needsHuman !== undefined}
        onResolve={thread.onNeedsHumanResolve}
        agentName={agentName}
      />
      {thread.actionRow}
    </div>
  );
}

export function ThreadWithStorage(props: ThreadWithStorageProps) {
  const { task, storage, run, needsHumanClearedAt } = props;
  const {
    threadRef,
    addCommentAndFollow,
    removeComment,
    agentName,
    chatLastActivityAt,
    milestonesError,
    timelineItems,
  } = useTaskThread({ task, storage, run, needsHumanClearedAt });

  return (
    <>
      <div ref={threadRef} data-testid="task-thread" className={THREAD_CLASS}>
        <DescriptionMessage {...props} />

        {props.childrenPanel}

        <TaskRunActivityRow
          run={run.t3?.run}
          agentName={agentName}
          waitingForCode={run.waitingForCode}
          lastActivityAt={chatLastActivityAt}
          now={run.now}
        />

        {milestonesError !== null && (
          <p role="alert" className="m-0 ml-9 text-2xs text-danger">
            {milestonesError}
          </p>
        )}

        <TimelineList
          items={timelineItems}
          task={task}
          storage={storage}
          agentName={agentName}
          isWaitingForHuman={run.isWaitingForHuman}
          run={run.t3?.run}
          projectNotificationLevel={props.projectNotificationLevel}
          onNotificationLevelChange={props.onNotificationLevelChange}
          onDeleteComment={removeComment}
        />
      </div>

      <ComposerDock thread={props} agentName={agentName} addComment={addCommentAndFollow} />
    </>
  );
}
