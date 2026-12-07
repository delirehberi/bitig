import { Copy, KeyRound, Plus, Trash2 } from "lucide-react";
import { useState, type SyntheticEvent } from "react";
import type { useAuth } from "../../auth/useAuth";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { createMyToken, type AccessTokenItem } from "../../services/multi-user";

type OrgMembership = ReturnType<typeof useAuth>["memberships"][number];

function CreatedTokenBanner({ token }: { readonly token: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div role="status" className="mb-4 rounded-md border border-accent/40 bg-accent-soft p-4 text-xs text-accent-ink">
      <div className="mb-1 font-bold">Copy your new personal access token now — it will not be shown again:</div>
      <div className="flex items-center gap-2">
        <code className="flex-1 overflow-x-auto rounded bg-paper px-2.5 py-1.5 font-mono text-xs text-ink">
          {token}
        </code>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(token);
            setCopied(true);
          }}
          className="inline-flex items-center gap-1 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper"
        >
          <Copy size={12} aria-hidden="true" />
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

interface TokenCreateFormProps {
  readonly memberships: readonly OrgMembership[];
  readonly defaultOrgId: string;
  readonly onCreated: (plaintext: string, credential: AccessTokenItem) => void;
  readonly onError: (message: string | null) => void;
}

function useTokenCreateForm({ defaultOrgId, onCreated, onError }: Omit<TokenCreateFormProps, "memberships">) {
  const [tokenName, setTokenName] = useState("");
  const [tokenOrgId, setTokenOrgId] = useState(defaultOrgId);
  const [creating, setCreating] = useState(false);
  const selectedOrgId = tokenOrgId || defaultOrgId;

  async function handleSubmit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!tokenName.trim() || !selectedOrgId) return;
    setCreating(true);
    onError(null);
    try {
      const res = await createMyToken({ name: tokenName.trim(), orgId: selectedOrgId });
      setTokenName("");
      onCreated(res.token, res.credential);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not create token");
    } finally {
      setCreating(false);
    }
  }

  return { tokenName, setTokenName, selectedOrgId, setTokenOrgId, creating, handleSubmit };
}

function TokenOrgSelect({
  memberships,
  value,
  disabled,
  onChange,
}: {
  readonly memberships: TokenCreateFormProps["memberships"];
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (orgId: string) => void;
}) {
  return (
    <div>
      <label htmlFor="token-org" className="block text-xs font-semibold text-ink-2">
        Organisation
      </label>
      <select
        id="token-org"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        className="mt-1 w-full rounded-md border border-rule bg-paper px-3 py-1.5 text-sm text-ink"
        disabled={disabled}
      >
        {memberships.map((m) => (
          <option key={m.organisation.id} value={m.organisation.id}>
            {m.organisation.name} (/{m.organisation.slug})
          </option>
        ))}
      </select>
    </div>
  );
}

function TokenCreateForm({ memberships, defaultOrgId, onCreated, onError }: TokenCreateFormProps) {
  const form = useTokenCreateForm({ defaultOrgId, onCreated, onError });

  return (
    <form onSubmit={(e) => void form.handleSubmit(e)} className="mb-6 rounded-md border border-rule bg-paper-2 p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="token-name" className="block text-xs font-semibold text-ink-2">
            Token name
          </label>
          <input
            id="token-name"
            type="text"
            required
            placeholder="Claude Code MCP"
            value={form.tokenName}
            onChange={(e) => {
              form.setTokenName(e.target.value);
            }}
            className="mt-1 w-full rounded-md border border-rule bg-paper px-3 py-1.5 text-sm text-ink"
            disabled={form.creating}
          />
        </div>
        <TokenOrgSelect
          memberships={memberships}
          value={form.selectedOrgId}
          disabled={form.creating}
          onChange={form.setTokenOrgId}
        />
      </div>
      <div className="mt-3 flex justify-end">
        <button
          type="submit"
          disabled={form.creating || !form.tokenName.trim()}
          className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
        >
          <Plus size={14} aria-hidden="true" />
          {form.creating ? "Creating\u2026" : "Generate token"}
        </button>
      </div>
    </form>
  );
}

function TokenListRow({
  token,
  onRevoke,
}: {
  readonly token: AccessTokenItem;
  readonly onRevoke: (id: string) => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-rule bg-paper-2 px-4 py-2.5 text-xs">
      <div>
        <div className="flex items-center gap-2">
          <span className="font-semibold text-ink">{token.name}</span>
          <code className="rounded bg-paper px-1.5 py-0.5 font-mono text-2xs text-ink-3">{token.prefix}…</code>
          <span className="font-mono text-2xs text-ink-3">/{token.orgSlug}</span>
        </div>
        <div className="mt-0.5 text-2xs text-ink-3">
          Created{" "}
          <time dateTime={token.createdAt} title={formatFullTimestamp(token.createdAt)}>
            {formatTimeAgo(token.createdAt)}
          </time>
          {token.lastUsedAt && (
            <>
              {" \u00b7 Last used "}
              <time dateTime={token.lastUsedAt} title={formatFullTimestamp(token.lastUsedAt)}>
                {formatTimeAgo(token.lastUsedAt)}
              </time>
            </>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={() => {
          onRevoke(token.id);
        }}
        aria-label={`Revoke token ${token.name}`}
        className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2.5 py-1 text-xs font-medium text-danger hover:bg-danger-soft"
      >
        <Trash2 size={12} aria-hidden="true" />
        Revoke
      </button>
    </li>
  );
}

function TokenList({
  tokens,
  onRevoke,
}: {
  readonly tokens: readonly AccessTokenItem[];
  readonly onRevoke: (id: string) => void;
}) {
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {tokens.map((token) => (
        <TokenListRow key={token.id} token={token} onRevoke={onRevoke} />
      ))}
    </ul>
  );
}

interface PersonalAccessTokensSectionProps {
  readonly memberships: readonly OrgMembership[];
  readonly defaultOrgId: string;
  readonly tokens: readonly AccessTokenItem[];
  readonly loading: boolean;
  readonly onTokenCreated: (credential: AccessTokenItem) => void;
  readonly onRevokeToken: (id: string) => void;
  readonly onError: (message: string | null) => void;
}

export function PersonalAccessTokensSection(props: PersonalAccessTokensSectionProps) {
  const [createdPlaintextToken, setCreatedPlaintextToken] = useState<string | null>(null);

  return (
    <section
      aria-labelledby="security-tokens-heading"
      className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <h2
        id="security-tokens-heading"
        className="m-0 mb-2 flex items-center gap-2 font-display text-base font-bold text-ink"
      >
        <KeyRound size={16} aria-hidden="true" className="text-accent-ink" />
        Personal Access Tokens
      </h2>
      <p className="m-0 mb-4 text-xs text-ink-3">
        Personal access tokens (<code className="font-mono">btg_...</code>) authenticate CLI, MCP, and API requests on
        your behalf.
      </p>
      {createdPlaintextToken && <CreatedTokenBanner key={createdPlaintextToken} token={createdPlaintextToken} />}
      <TokenCreateForm
        memberships={props.memberships}
        defaultOrgId={props.defaultOrgId}
        onCreated={(plaintext, credential) => {
          setCreatedPlaintextToken(plaintext);
          props.onTokenCreated(credential);
        }}
        onError={props.onError}
      />
      {props.loading ? (
        <p className="m-0 text-xs text-ink-3">Loading tokens…</p>
      ) : props.tokens.length === 0 ? (
        <p className="m-0 text-xs text-ink-3">No personal access tokens issued yet.</p>
      ) : (
        <TokenList tokens={props.tokens} onRevoke={props.onRevokeToken} />
      )}
    </section>
  );
}
