import { useState } from "react";
import { MCP_TOKEN_ACTIVE_LIMIT, type McpTokenMetadata } from "@bitig/core";
import { RefreshCw } from "lucide-react";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";

const BUTTON_CLASS =
  "rounded-md border border-rule px-3 py-2 text-sm font-semibold text-ink hover:bg-paper-2 disabled:cursor-not-allowed disabled:opacity-50";

function tokenStatusLabel(token: McpTokenMetadata, now: number): string {
  if (token.revokedAt !== null) return "Revoked";
  if (token.expiresAt !== null && new Date(token.expiresAt).getTime() <= now) return "Expired";
  return "Active";
}

function RevokeConfirmationBox({
  label,
  busy,
  isPending,
  onConfirm,
  onCancel,
}: {
  readonly label: string;
  readonly busy: boolean;
  readonly isPending: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <div
      role="group"
      aria-label={`Confirm revoke ${label}`}
      className="rounded-md border border-danger/30 p-3 text-sm text-ink"
    >
      <p className="mt-0">
        Revoke {label}? This client will lose access. Other tokens, including existing environment tokens, stay
        unchanged.
      </p>
      <div className="flex gap-2">
        <button type="button" disabled={busy} className={BUTTON_CLASS} onClick={onConfirm}>
          Confirm revoke
        </button>
        <button type="button" disabled={isPending} className={BUTTON_CLASS} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

interface TokenListItemProps {
  readonly token: McpTokenMetadata;
  readonly now: number;
  readonly isConfirming: boolean;
  readonly busy: boolean;
  readonly isPending: boolean;
  readonly onRequestRevoke: () => void;
  readonly onConfirmRevoke: () => void;
  readonly onCancelRevoke: () => void;
}

function TokenListItem(props: TokenListItemProps) {
  const { token, now, isConfirming, busy, isPending } = props;
  const status = tokenStatusLabel(token, now);
  return (
    <li className="flex flex-col gap-3 py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 text-sm">
          <p className="m-0 break-words font-semibold text-ink">
            {token.label} <span className="ml-2 text-xs font-normal text-ink-3">{status}</span>
          </p>
          <p className="my-1 text-xs text-ink-2">
            {token.transport === "bearer" ? "Bearer header" : "URL query"} · Created{" "}
            <time dateTime={token.createdAt} title={formatFullTimestamp(token.createdAt)}>
              {formatTimeAgo(token.createdAt, new Date(now))}
            </time>
          </p>
          <p className="m-0 text-xs text-ink-3">
            {token.expiresAt === null ? "No expiry" : `Expires ${new Date(token.expiresAt).toLocaleString()}`}
          </p>
        </div>
        {token.revokedAt === null && (
          <button
            type="button"
            aria-label={`Revoke ${token.label}`}
            disabled={busy}
            className={BUTTON_CLASS}
            onClick={props.onRequestRevoke}
          >
            Revoke
          </button>
        )}
      </div>
      {isConfirming && (
        <RevokeConfirmationBox
          label={token.label}
          busy={busy}
          isPending={isPending}
          onConfirm={props.onConfirmRevoke}
          onCancel={props.onCancelRevoke}
        />
      )}
    </li>
  );
}

export interface ClientTokensSectionProps {
  readonly tokens: readonly McpTokenMetadata[];
  readonly now: number;
  readonly isLoading: boolean;
  readonly isPending: boolean;
  readonly onRefresh: () => void;
  readonly onRevoke: (id: string) => Promise<void>;
}

function ClientTokensHeader({ busy, onRefresh }: { readonly busy: boolean; readonly onRefresh: () => void }) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="tokens-heading" className="m-0 font-display text-lg font-bold text-ink">
          Client tokens
        </h2>
        <button type="button" onClick={onRefresh} disabled={busy} className={`${BUTTON_CLASS} flex items-center gap-2`}>
          <RefreshCw size={14} aria-hidden="true" />
          Reload tokens
        </button>
      </div>
      <p className="text-xs text-ink-3">
        Up to {MCP_TOKEN_ACTIVE_LIMIT} active tokens. All active tokens and recent inactive tokens are listed; secrets
        cannot be retrieved.
      </p>
    </>
  );
}

export function ClientTokensSection({
  tokens,
  now,
  isLoading,
  isPending,
  onRefresh,
  onRevoke,
}: ClientTokensSectionProps) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const busy = isLoading || isPending;

  return (
    <section aria-labelledby="tokens-heading" className="rounded-lg border border-rule bg-paper p-6 shadow-xs">
      <ClientTokensHeader busy={busy} onRefresh={onRefresh} />
      {isLoading ? (
        <p role="status" className="text-sm text-ink-2">
          Loading tokens…
        </p>
      ) : tokens.length === 0 ? (
        <p className="text-sm text-ink-2">No generated tokens yet. Your existing environment tokens are unaffected.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col divide-y divide-rule p-0">
          {tokens.map((token) => (
            <TokenListItem
              key={token.id}
              token={token}
              now={now}
              isConfirming={confirmId === token.id}
              busy={busy}
              isPending={isPending}
              onRequestRevoke={() => {
                setConfirmId(token.id);
              }}
              onConfirmRevoke={() => {
                setConfirmId(null);
                void onRevoke(token.id);
              }}
              onCancelRevoke={() => {
                setConfirmId(null);
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
