import { useState } from "react";
import { MCP_TOKEN_LABEL_MAX_LENGTH, type CreatedMcpToken, type McpTokenTransport } from "@bitig/core";
import { KeyRound, ShieldCheck } from "lucide-react";
import { useMcpTokens } from "../../hooks/useMcpTokens";
import { ClientTokensSection } from "./McpClientTokensSection";

const INPUT_CLASS =
  "w-full rounded-md border border-rule bg-paper px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent";
const BUTTON_CLASS =
  "rounded-md border border-rule px-3 py-2 text-sm font-semibold text-ink hover:bg-paper-2 disabled:cursor-not-allowed disabled:opacity-50";

interface RevealedTokenSectionProps {
  readonly created: CreatedMcpToken;
  readonly onCopy: () => void;
  readonly onDismiss: () => void;
}

function RevealedTokenSection({ created, onCopy, onDismiss }: RevealedTokenSectionProps) {
  return (
    <section
      aria-labelledby="new-token-heading"
      className="flex flex-col gap-3 rounded-lg border border-accent/30 bg-accent-soft p-5"
    >
      <h2 id="new-token-heading" className="m-0 font-display text-lg font-bold text-ink">
        Save your token now
      </h2>
      <p className="m-0 text-sm text-ink-2">
        This secret is shown only once. Dismissing it or leaving this tab clears it. If lost, revoke this token and
        create another.
      </p>
      <label className="text-sm font-semibold text-ink" htmlFor="revealed-mcp-token">
        New token for {created.credential.label}
      </label>
      <textarea
        id="revealed-mcp-token"
        readOnly
        value={created.token}
        spellCheck={false}
        autoComplete="off"
        className={`${INPUT_CLASS} font-mono`}
      />
      <p className="m-0 break-all font-mono text-xs text-ink-2">
        {created.credential.transport === "bearer"
          ? "Send Authorization: Bearer <token> to /mcp"
          : "Use /mcp?token=<token> without an Authorization header"}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={BUTTON_CLASS} onClick={onCopy}>
          Copy token
        </button>
        <button type="button" className={BUTTON_CLASS} onClick={onDismiss}>
          I saved it — dismiss
        </button>
      </div>
    </section>
  );
}

interface CreateTokenFormProps {
  readonly disableSubmit: boolean;
  readonly isPending: boolean;
  readonly onCreate: (input: {
    label: string;
    transport: McpTokenTransport;
    expiresAt: string | null;
  }) => Promise<void>;
  readonly onInputError: (message: string | null) => void;
}

function TransportAndExpiryFields({
  transport,
  expiry,
  onTransportChange,
  onExpiryChange,
}: {
  readonly transport: McpTokenTransport;
  readonly expiry: string;
  readonly onTransportChange: (next: McpTokenTransport) => void;
  readonly onExpiryChange: (next: string) => void;
}) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm font-semibold text-ink">
          Authentication
          <select
            value={transport}
            onChange={(e) => {
              onTransportChange(e.target.value === "query" ? "query" : "bearer");
            }}
            className={INPUT_CLASS}
          >
            <option value="bearer">Bearer header (recommended)</option>
            <option value="query">URL query token</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm font-semibold text-ink">
          Expires at (optional, local time)
          <input
            type="datetime-local"
            value={expiry}
            onChange={(e) => {
              onExpiryChange(e.target.value);
            }}
            className={INPUT_CLASS}
          />
        </label>
      </div>
      {transport === "query" && (
        <p role="note" className="m-0 text-sm text-danger">
          URL tokens can appear in client history and infrastructure logs. Prefer a Bearer header whenever your client
          supports it.
        </p>
      )}
    </>
  );
}

function parseFutureExpiry(expiry: string): { readonly iso: string | null } | { readonly error: string } {
  if (expiry.length === 0) return { iso: null };
  const parsed = new Date(expiry);
  if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
    return { error: "Choose an expiry in the future, or leave it empty." };
  }
  return { iso: parsed.toISOString() };
}

function ClientNameInput({ value, onChange }: { readonly value: string; readonly onChange: (next: string) => void }) {
  return (
    <label className="flex flex-col gap-1 text-sm font-semibold text-ink">
      Client name
      <input
        required
        maxLength={MCP_TOKEN_LABEL_MAX_LENGTH}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        placeholder="e.g. Claude Desktop on laptop"
        className={INPUT_CLASS}
      />
    </label>
  );
}

function CreateTokenSection({ disableSubmit, isPending, onCreate, onInputError }: CreateTokenFormProps) {
  const [label, setLabel] = useState("");
  const [transport, setTransport] = useState<McpTokenTransport>("bearer");
  const [expiry, setExpiry] = useState("");

  async function submit(event: React.SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    onInputError(null);
    const parsed = parseFutureExpiry(expiry);
    if ("error" in parsed) {
      onInputError(parsed.error);
      return;
    }
    await onCreate({ label, transport, expiresAt: parsed.iso });
  }

  return (
    <section aria-labelledby="create-token-heading" className="rounded-lg border border-rule bg-paper p-6 shadow-xs">
      <h2 id="create-token-heading" className="m-0 flex items-center gap-2 font-display text-lg font-bold text-ink">
        <KeyRound size={18} aria-hidden="true" />
        Create MCP token
      </h2>
      <form
        onSubmit={(event) => {
          void submit(event);
        }}
        className="mt-5 flex flex-col gap-4"
      >
        <ClientNameInput value={label} onChange={setLabel} />
        <TransportAndExpiryFields
          transport={transport}
          expiry={expiry}
          onTransportChange={setTransport}
          onExpiryChange={setExpiry}
        />
        <button
          type="submit"
          disabled={disableSubmit || label.trim().length === 0}
          className="self-start rounded-md bg-accent px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isPending ? "Working…" : "Generate token"}
        </button>
      </form>
    </section>
  );
}

function McpTokensIntroAndAlerts({
  alertMessage,
  notice,
}: {
  readonly alertMessage: string | null;
  readonly notice: string | null;
}) {
  return (
    <>
      <div
        role="note"
        className="flex items-start gap-3 rounded-lg border border-rule bg-paper-2 p-4 text-sm text-ink-2"
      >
        <ShieldCheck size={20} aria-hidden="true" className="shrink-0 text-accent-ink" />
        <p className="m-0">
          Existing environment tokens remain unchanged and are never displayed here. New tokens grant full MCP access to
          Bitig; create one per client so you can revoke it independently.
        </p>
      </div>
      {alertMessage && (
        <p role="alert" className="m-0 rounded-md border border-danger/30 bg-danger-soft p-3 text-sm text-danger">
          {alertMessage}
        </p>
      )}
      {notice && (
        <p role="status" className="m-0 text-sm text-accent-ink">
          {notice}
        </p>
      )}
    </>
  );
}

export function McpTokensPanel() {
  const state = useMcpTokens();
  const [inputError, setInputError] = useState<string | null>(null);
  const alertMessage = inputError ?? state.error;

  return (
    <div className="flex flex-col gap-6">
      <McpTokensIntroAndAlerts alertMessage={alertMessage} notice={state.notice} />
      {state.created && (
        <RevealedTokenSection
          created={state.created}
          onCopy={() => {
            void state.copy();
          }}
          onDismiss={state.dismiss}
        />
      )}
      <CreateTokenSection
        disableSubmit={state.isLoading || state.isPending || state.error !== null || state.created !== null}
        isPending={state.isPending}
        onCreate={state.create}
        onInputError={setInputError}
      />
      <ClientTokensSection
        tokens={state.tokens}
        now={state.now}
        isLoading={state.isLoading}
        isPending={state.isPending}
        onRefresh={state.refresh}
        onRevoke={state.revoke}
      />
    </div>
  );
}
