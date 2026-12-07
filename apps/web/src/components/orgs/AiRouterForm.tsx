import type { SyntheticEvent } from "react";
import { Activity, Save, Trash2 } from "lucide-react";
import { AI_ROUTER_API_STYLES, AI_ROUTER_BASE_URL_MAX, AI_ROUTER_MODEL_MAX, type AiRouterApiStyle } from "@bitig/core";
import type { AiRouterSettingsView, AiRouterTestResult } from "../../services/run-orchestration";

export interface AiRouterFormState {
  readonly baseUrl: string;
  readonly model: string;
  readonly apiStyle: AiRouterApiStyle;
  readonly enabled: boolean;
  /** A new token typed in; the stored one is never read back. */
  readonly newToken: string;
  readonly removeToken: boolean;
}

const API_STYLE_LABELS: Record<AiRouterApiStyle, string> = {
  "cloudflare-run": "Cloudflare Workers AI (run)",
  "cloudflare-clef": "Cloudflare Clef (decision model)",
  openai: "OpenAI-compatible (responses)",
  "openai-chat": "OpenAI-compatible (chat completions)",
};

function describeStoredToken(view: Pick<AiRouterSettingsView, "hasToken" | "tokenLast4">): string {
  if (!view.hasToken) return "Not set";
  return view.tokenLast4 ? `Set, ends in ${view.tokenLast4}` : "Set";
}

function describeTest(result: AiRouterTestResult): string {
  if (result.ok) {
    return result.suggestion
      ? `The endpoint answered: it suggests level "${result.suggestion.level}".`
      : "The endpoint answered.";
  }
  const status = result.status !== undefined ? ` (HTTP ${String(result.status)})` : "";
  return `The endpoint did not answer${status}: ${result.error ?? "unknown error"}`;
}

interface EndpointFieldsProps {
  readonly form: AiRouterFormState;
  readonly isBusy: boolean;
  readonly onPatch: (next: Partial<AiRouterFormState>) => void;
}

function AiRouterModelAndStyleFields({ form, isBusy, onPatch }: EndpointFieldsProps) {
  return (
    <div className="flex flex-wrap gap-3">
      <div className="min-w-0 flex-1">
        <label htmlFor="ai-router-model" className="block text-xs font-semibold text-ink-2">
          Model ID
        </label>
        <input
          id="ai-router-model"
          type="text"
          value={form.model}
          maxLength={AI_ROUTER_MODEL_MAX}
          disabled={isBusy}
          onChange={(e) => {
            onPatch({ model: e.target.value });
          }}
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 font-mono text-xs text-ink"
        />
      </div>
      <div>
        <label htmlFor="ai-router-style" className="block text-xs font-semibold text-ink-2">
          API style
        </label>
        <select
          id="ai-router-style"
          value={form.apiStyle}
          disabled={isBusy}
          onChange={(e) => {
            const style = AI_ROUTER_API_STYLES.find((s) => s === e.target.value);
            if (style) onPatch({ apiStyle: style });
          }}
          className="mt-1 rounded-md border border-rule bg-paper-2 px-3 py-2 text-xs text-ink"
        >
          {AI_ROUTER_API_STYLES.map((style) => (
            <option key={style} value={style}>
              {API_STYLE_LABELS[style]}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

function AiRouterEndpointFields({ form, isBusy, onPatch }: EndpointFieldsProps) {
  return (
    <>
      <div>
        <label htmlFor="ai-router-url" className="block text-xs font-semibold text-ink-2">
          Endpoint URL
        </label>
        <input
          id="ai-router-url"
          type="url"
          value={form.baseUrl}
          maxLength={AI_ROUTER_BASE_URL_MAX}
          placeholder="https://api.cloudflare.com/client/v4/accounts/…/ai/run"
          disabled={isBusy}
          onChange={(e) => {
            onPatch({ baseUrl: e.target.value });
          }}
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 font-mono text-xs text-ink"
        />
      </div>
      <AiRouterModelAndStyleFields form={form} isBusy={isBusy} onPatch={onPatch} />
    </>
  );
}

interface TokenFieldProps {
  readonly view: AiRouterSettingsView;
  readonly form: AiRouterFormState;
  readonly isBusy: boolean;
  readonly onPatch: (next: Partial<AiRouterFormState>) => void;
}

function AiRouterTokenField({ view, form, isBusy, onPatch }: TokenFieldProps) {
  const showPendingRemoval = form.removeToken && !form.newToken.trim();
  return (
    <div>
      <label htmlFor="ai-router-token" className="block text-xs font-semibold text-ink-2">
        API token
      </label>
      <p data-testid="ai-router-token-status" className="m-0 mt-0.5 text-2xs text-ink-3">
        {describeStoredToken(view)}
        {showPendingRemoval ? " (will be removed on save)" : ""}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <input
          id="ai-router-token"
          type="password"
          autoComplete="off"
          value={form.newToken}
          placeholder={view.hasToken ? "Type a new token to replace it" : "Paste a token"}
          disabled={isBusy}
          onChange={(e) => {
            onPatch({ newToken: e.target.value, removeToken: false });
          }}
          className="min-w-0 flex-1 rounded-md border border-rule bg-paper-2 px-3 py-2 font-mono text-xs text-ink"
        />
        {view.hasToken && (
          <button
            type="button"
            disabled={isBusy}
            onClick={() => {
              onPatch({ newToken: "", removeToken: !form.removeToken });
            }}
            className="rounded-md border border-rule bg-paper-2 px-3 py-2 text-xs text-ink-2 hover:bg-paper-3 disabled:opacity-50"
          >
            {form.removeToken ? "Keep token" : "Remove token"}
          </button>
        )}
      </div>
    </div>
  );
}

interface FormActionsProps {
  readonly showRemove: boolean;
  readonly isBusy: boolean;
  readonly canTest: boolean;
  readonly isComplete: boolean;
  readonly onTest: () => void;
  readonly onRemove: () => void;
}

function AiRouterFormActions({ showRemove, isBusy, canTest, isComplete, onTest, onRemove }: FormActionsProps) {
  return (
    <div className="flex flex-wrap justify-between gap-2">
      <div className="flex gap-2">
        <button
          type="button"
          disabled={isBusy || !canTest}
          onClick={onTest}
          className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-paper-2 px-3 py-2 text-xs font-semibold text-ink hover:bg-paper-3 disabled:opacity-50"
        >
          <Activity size={14} aria-hidden="true" />
          Test
        </button>
        {showRemove ? (
          <button
            type="button"
            disabled={isBusy}
            onClick={onRemove}
            className="inline-flex items-center gap-1.5 rounded-md border border-danger/30 bg-paper px-3 py-2 text-xs font-semibold text-danger hover:bg-danger-soft disabled:opacity-50"
          >
            <Trash2 size={14} aria-hidden="true" />
            Remove router
          </button>
        ) : null}
      </div>
      <button
        type="submit"
        disabled={isBusy || !isComplete}
        className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
      >
        <Save size={14} aria-hidden="true" />
        Save router
      </button>
    </div>
  );
}

interface AiRouterFormProps {
  readonly view: AiRouterSettingsView;
  readonly form: AiRouterFormState;
  readonly isBusy: boolean;
  readonly testResult: AiRouterTestResult | null;
  readonly onPatch: (next: Partial<AiRouterFormState>) => void;
  readonly onSave: (event: SyntheticEvent<HTMLFormElement>) => void;
  readonly onTest: () => void;
  readonly onRemove: () => void;
}

export function AiRouterForm(props: AiRouterFormProps) {
  const { view, form, isBusy, testResult, onPatch, onSave, onTest, onRemove } = props;
  const isComplete = form.baseUrl.trim().length > 0 && form.model.trim().length > 0;
  const hasUsableToken = form.newToken.trim().length > 0 || (view.hasToken && !form.removeToken);
  const canTest = isComplete && hasUsableToken;

  return (
    <form onSubmit={onSave} className="flex flex-col gap-3">
      <AiRouterEndpointFields form={form} isBusy={isBusy} onPatch={onPatch} />
      <AiRouterTokenField view={view} form={form} isBusy={isBusy} onPatch={onPatch} />

      <label className="inline-flex items-center gap-2 text-xs text-ink-2">
        <input
          type="checkbox"
          checked={form.enabled}
          disabled={isBusy}
          onChange={(e) => {
            onPatch({ enabled: e.target.checked });
          }}
        />
        Enabled: suggest a run profile when a task is approved, and offer Suggest on tasks
      </label>

      {testResult && (
        <p
          role="status"
          data-testid="ai-router-test-result"
          className={`m-0 rounded-md border px-3 py-2 text-xs ${
            testResult.ok ? "border-ok/30 bg-paper-2 text-ink" : "border-danger/30 bg-danger-soft text-danger"
          }`}
        >
          {describeTest(testResult)}
        </p>
      )}

      <AiRouterFormActions
        showRemove={Boolean(view.configured || view.baseUrl)}
        isBusy={isBusy}
        canTest={canTest}
        isComplete={isComplete}
        onTest={onTest}
        onRemove={onRemove}
      />
    </form>
  );
}
