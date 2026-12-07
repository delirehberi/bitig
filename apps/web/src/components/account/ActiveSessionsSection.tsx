import { Laptop, ShieldCheck } from "lucide-react";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import type { SessionDeviceInfo } from "../../services/multi-user";

function SessionRow({
  session,
  onRevoke,
}: {
  readonly session: SessionDeviceInfo;
  readonly onRevoke: (id: string) => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-rule bg-paper-2 px-4 py-2.5 text-xs">
      <div>
        <div className="flex items-center gap-2">
          <span className="font-semibold text-ink">{session.userAgent ?? "Browser session"}</span>
          {session.current && (
            <span className="inline-flex items-center gap-1 rounded-pill bg-accent-soft px-2 py-0.5 text-2xs font-semibold text-accent-ink">
              <ShieldCheck size={11} aria-hidden="true" />
              Current session
            </span>
          )}
        </div>
        <div className="mt-0.5 text-2xs text-ink-3">
          {session.ip ? `${session.ip} \u00b7 ` : ""}
          Last active{" "}
          <time dateTime={session.lastSeenAt} title={formatFullTimestamp(session.lastSeenAt)}>
            {formatTimeAgo(session.lastSeenAt)}
          </time>
        </div>
      </div>
      {!session.current && (
        <button
          type="button"
          onClick={() => {
            onRevoke(session.id);
          }}
          className="rounded-md border border-rule bg-paper px-2.5 py-1 text-xs font-medium text-danger hover:bg-danger-soft"
        >
          Revoke
        </button>
      )}
    </li>
  );
}

function ActiveSessionsHeader({
  count,
  onRevokeOtherSessions,
}: {
  readonly count: number;
  readonly onRevokeOtherSessions: () => void;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2
          id="security-sessions-heading"
          className="m-0 flex items-center gap-2 font-display text-base font-bold text-ink"
        >
          <Laptop size={16} aria-hidden="true" className="text-accent-ink" />
          Active Sessions ({String(count)})
        </h2>
        <p className="m-0 mt-0.5 text-xs text-ink-3">Devices currently signed in to your account.</p>
      </div>
      {count > 1 && (
        <button
          type="button"
          onClick={onRevokeOtherSessions}
          className="rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs font-semibold text-ink-2 hover:text-ink"
        >
          Sign out all other sessions
        </button>
      )}
    </div>
  );
}

export function ActiveSessionsSection({
  sessions,
  loading,
  onRevokeSession,
  onRevokeOtherSessions,
}: {
  readonly sessions: readonly SessionDeviceInfo[];
  readonly loading: boolean;
  readonly onRevokeSession: (id: string) => void;
  readonly onRevokeOtherSessions: () => void;
}) {
  return (
    <section
      aria-labelledby="security-sessions-heading"
      className="rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <ActiveSessionsHeader count={sessions.length} onRevokeOtherSessions={onRevokeOtherSessions} />
      {loading ? (
        <p className="m-0 text-xs text-ink-3">Loading sessions…</p>
      ) : sessions.length === 0 ? (
        <p className="m-0 text-xs text-ink-3">No active server sessions found.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {sessions.map((session) => (
            <SessionRow key={session.id} session={session} onRevoke={onRevokeSession} />
          ))}
        </ul>
      )}
    </section>
  );
}
