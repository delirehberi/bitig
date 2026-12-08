import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import type { ProjectT3Thread } from "@bitig/core";
import { respondToConversationT3Request } from "../../services/t3";
import { T3PermissionNotice } from "../tasks/T3PermissionNotice";
import { PendingQuestionsForm } from "../tasks/t3-section/T3ActiveRunDetails";
import { errorMessage } from "./conversation-model";
import { needsAnswerInT3, type ConversationRequest } from "./useConversationMessages";

interface PendingRequestProps {
  readonly thread: ProjectT3Thread;
  readonly request: ConversationRequest;
  readonly onUpdated: (thread: ProjectT3Thread) => void;
  readonly reload: () => void;
}

function useConversationAnswer(props: PendingRequestProps) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );
  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const requestId = props.request.id;
    if (!requestId || isBusy) return;
    const pendingController = new AbortController();
    controller.current = pendingController;
    setIsBusy(true);
    setError(null);
    try {
      const updated = await respondToConversationT3Request(
        props.thread,
        { requestId, answers },
        pendingController.signal,
      );
      if (pendingController.signal.aborted) return;
      props.onUpdated(updated);
      props.reload();
    } catch (err: unknown) {
      if (!pendingController.signal.aborted) setError(errorMessage(err, "Could not send your answer."));
    } finally {
      if (!pendingController.signal.aborted) setIsBusy(false);
    }
  }
  return { answers, setAnswers, isBusy, error, submit };
}

function ConversationQuestion(props: PendingRequestProps) {
  const state = useConversationAnswer(props);
  return (
    <div className="mt-3">
      <PendingQuestionsForm
        pendingQuestions={props.request.questions}
        answers={state.answers}
        isBusy={state.isBusy}
        onAnswerChange={(id, value) => {
          state.setAnswers((current) => ({ ...current, [id]: value }));
        }}
        onSubmit={(event) => {
          void state.submit(event);
        }}
      />
      {state.error && (
        <p role="alert" className="text-xs text-danger">
          {state.error}
        </p>
      )}
    </div>
  );
}

export function ConversationPendingRequest(props: PendingRequestProps) {
  const { thread, request } = props;
  if (thread.state !== "waiting_for_approval") return null;
  if (needsAnswerInT3(thread, request)) return <T3PermissionNotice link={thread.link} isUnknown={request.isUnknown} />;
  return <ConversationQuestion key={request.id} {...props} />;
}
