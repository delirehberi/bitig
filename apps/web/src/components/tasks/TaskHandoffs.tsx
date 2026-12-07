import { ROLE_ROUTER_ACTOR, handoffNextRoleSlug, type TaskHandoff } from "@bitig/core";
import { useTaskHandoffs } from "../../hooks/useTaskHandoffs";

interface NextRoleProps {
  readonly handoff: TaskHandoff;
  readonly isLatest: boolean;
  readonly isConfirming: boolean;
  readonly onConfirm: () => void;
}

function NextRole({ handoff, isLatest, isConfirming, onConfirm }: NextRoleProps) {
  const nextRole = handoffNextRoleSlug(handoff);
  if (handoff.confirmedAt) {
    return handoff.confirmedBy === ROLE_ROUTER_ACTOR ? (
      <p>Routed automatically to {nextRole}.</p>
    ) : (
      <p>Confirmed: {nextRole}. Start a new run to continue.</p>
    );
  }
  if (!nextRole) return <p>No next role requested</p>;
  if (!isLatest) return <p>Superseded</p>;
  return (
    <div className="space-y-2">
      <p>Next role: {nextRole}. Confirming does not start a run.</p>
      <button
        type="button"
        disabled={isConfirming}
        onClick={onConfirm}
        className="rounded-md border px-3 py-1 disabled:opacity-50"
      >
        {isConfirming ? "Confirming…" : `Confirm ${nextRole}`}
      </button>
    </div>
  );
}

function HandoffPacketDetails({ handoff }: { readonly handoff: TaskHandoff }) {
  return (
    <>
      <p className="font-medium">
        {handoff.packet.status.replaceAll("_", " ")} · {new Date(handoff.createdAt).toLocaleString()}
      </p>
      <p className="whitespace-pre-wrap">{handoff.packet.summary}</p>
      <p className="whitespace-pre-wrap">{handoff.packet.context_for_next}</p>
      {handoff.packet.artifacts.branch && (
        <p>
          Branch: <code>{handoff.packet.artifacts.branch}</code>
        </p>
      )}
      {handoff.packet.artifacts.pr && (
        <a className="underline" href={handoff.packet.artifacts.pr} target="_blank" rel="noreferrer">
          Pull request
        </a>
      )}
      {handoff.packet.artifacts.files.length > 0 && <p>Files: {handoff.packet.artifacts.files.join(", ")}</p>}
      {handoff.packet.open_questions.length > 0 && <p>Open questions: {handoff.packet.open_questions.join("; ")}</p>}
      {handoff.packet.learnings.length > 0 && (
        <details>
          <summary>Uncurated learnings ({handoff.packet.learnings.length})</summary>
          {handoff.packet.learnings.map((learning, learningIndex) => (
            <p key={learningIndex} className="whitespace-pre-wrap">
              {learning.kind}: {learning.title} — {learning.body}
              {learning.anchors.length > 0 ? ` (${learning.anchors.join(", ")})` : ""}
            </p>
          ))}
        </details>
      )}
    </>
  );
}

export function TaskHandoffs({ taskId }: { readonly taskId: string }) {
  const { handoffs, error, isLoading, isConfirming, confirm } = useTaskHandoffs(taskId);
  if (isLoading) return <p className="text-sm text-muted-foreground">Loading handoffs…</p>;
  if (!error && handoffs.length === 0) return null;
  return (
    <section aria-label="Handoff history" className="space-y-3 text-sm">
      <h3 className="font-medium">Handoff history</h3>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {handoffs.map((handoff, index) => (
        <article key={handoff.id} className="space-y-2 rounded-md border p-3">
          <HandoffPacketDetails handoff={handoff} />
          <NextRole
            handoff={handoff}
            isLatest={index === 0}
            isConfirming={isConfirming}
            onConfirm={() => {
              void confirm(handoff);
            }}
          />
        </article>
      ))}
    </section>
  );
}
