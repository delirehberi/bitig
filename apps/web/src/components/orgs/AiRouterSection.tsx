import { useEffect, useState, type SyntheticEvent } from "react";
import { Bot } from "lucide-react";
import {
  deleteAiRouter,
  fetchAiRouter,
  saveAiRouter,
  testAiRouter,
  type AiRouterSettingsView,
  type AiRouterTestResult,
} from "../../services/run-orchestration";
import { AiRouterForm, type AiRouterFormState } from "./AiRouterForm";

interface AiRouterSectionProps {
  readonly orgSlug: string;
}

function formFrom(view: AiRouterSettingsView): AiRouterFormState {
  return {
    baseUrl: view.baseUrl,
    model: view.model,
    apiStyle: view.apiStyle,
    enabled: view.enabled,
    newToken: "",
    removeToken: false,
  };
}

function buildTokenMutation(form: AiRouterFormState): { apiToken?: string; clearToken?: boolean } {
  const typedToken = form.newToken.trim();
  if (typedToken) return { apiToken: typedToken };
  if (form.removeToken) return { clearToken: true };
  return {};
}

function useAiRouterState(orgSlug: string) {
  const [view, setView] = useState<AiRouterSettingsView | null>(null);
  const [form, setForm] = useState<AiRouterFormState | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<AiRouterTestResult | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchAiRouter(orgSlug, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setView(res);
        setForm(formFrom(res));
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load AI router settings.");
      });
    return () => {
      controller.abort();
    };
  }, [orgSlug]);

  async function act(action: () => Promise<void>, failure: string) {
    setIsBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : failure);
    } finally {
      setIsBusy(false);
    }
  }

  return { view, setView, form, setForm, isBusy, error, notice, setNotice, testResult, setTestResult, act };
}

type AiRouterState = ReturnType<typeof useAiRouterState>;

function createAiRouterActions(orgSlug: string, state: AiRouterState, currentForm: AiRouterFormState) {
  const patch = (next: Partial<AiRouterFormState>) => {
    state.setForm((prev) => (prev ? { ...prev, ...next } : prev));
    state.setNotice(null);
  };
  const onSave = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    void state.act(async () => {
      const saved = await saveAiRouter(orgSlug, {
        baseUrl: currentForm.baseUrl.trim(),
        model: currentForm.model.trim(),
        apiStyle: currentForm.apiStyle,
        enabled: currentForm.enabled,
        ...buildTokenMutation(currentForm),
      });
      state.setView(saved);
      state.setForm(formFrom(saved));
      state.setNotice("AI router settings saved.");
    }, "Could not save AI router settings.");
  };
  const onTest = () => {
    state.setTestResult(null);
    const typedToken = currentForm.newToken.trim();
    void state.act(async () => {
      const result = await testAiRouter(orgSlug, {
        baseUrl: currentForm.baseUrl.trim(),
        model: currentForm.model.trim(),
        apiStyle: currentForm.apiStyle,
        ...(typedToken ? { apiToken: typedToken } : {}),
      });
      state.setTestResult(result);
    }, "Could not test the AI router.");
  };
  const onRemove = () => {
    void state.act(async () => {
      const cleared = await deleteAiRouter(orgSlug);
      state.setView(cleared);
      state.setForm(formFrom(cleared));
      state.setTestResult(null);
      state.setNotice("AI router removed.");
    }, "Could not remove AI router settings.");
  };
  return { patch, onSave, onTest, onRemove };
}

function AiRouterLoadingSection({ error }: { readonly error: string | null }) {
  return (
    <section className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs">
      <h2 className="m-0 mb-2 font-display text-base font-bold text-ink">AI router</h2>
      {error ? (
        <p role="alert" className="m-0 text-xs text-danger">
          {error}
        </p>
      ) : (
        <p className="m-0 text-xs text-ink-3">Loading AI router settings…</p>
      )}
    </section>
  );
}

/**
 * Organisation AI router settings (#BIT-188, owners only): the endpoint that suggests a task level,
 * effort and touched paths (#BIT-187). The API token is write-only.
 */
export function AiRouterSection({ orgSlug }: AiRouterSectionProps) {
  const state = useAiRouterState(orgSlug);
  if (!state.view || !state.form) {
    return <AiRouterLoadingSection error={state.error} />;
  }
  const actions = createAiRouterActions(orgSlug, state, state.form);

  return (
    <section
      aria-labelledby="org-ai-router-heading"
      className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <h2
        id="org-ai-router-heading"
        className="m-0 mb-1 flex items-center gap-2 font-display text-base font-bold text-ink"
      >
        <Bot size={16} aria-hidden="true" className="text-accent-ink" />
        AI router
      </h2>
      <p className="m-0 mb-4 text-xs text-ink-3">
        An endpoint that reads a task and the task levels above, then suggests a level, effort and touched paths. Its
        suggestions never replace a level set by you or an agent.
      </p>
      {state.error && (
        <div
          role="alert"
          className="mb-3 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger"
        >
          {state.error}
        </div>
      )}
      {state.notice && (
        <p role="status" className="m-0 mb-3 text-xs text-ink-2">
          {state.notice}
        </p>
      )}
      <AiRouterForm
        view={state.view}
        form={state.form}
        isBusy={state.isBusy}
        testResult={state.testResult}
        onPatch={actions.patch}
        onSave={actions.onSave}
        onTest={actions.onTest}
        onRemove={actions.onRemove}
      />
    </section>
  );
}
