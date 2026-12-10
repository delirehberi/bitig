import { useEffect, useState } from "react";

const EMAIL_PREFERENCE_PATH = "/api/me/run-notification-email";

function isEmailPreference(value: unknown): value is { readonly enabled: boolean } {
  return typeof value === "object" && value !== null && "enabled" in value && typeof value.enabled === "boolean";
}

async function fetchEmailPreference(init?: RequestInit): Promise<boolean> {
  const response = await fetch(EMAIL_PREFERENCE_PATH, init);
  const action = init?.method === "PUT" ? "save" : "load";
  if (!response.ok) throw new Error(`Could not ${action} run email settings.`);
  const result: unknown = await response.json();
  if (!isEmailPreference(result)) throw new Error("The run email settings response was invalid.");
  return result.enabled;
}

interface PreferenceControlsProps {
  readonly enabled: boolean | null;
  readonly saving: boolean;
  readonly error: string | null;
  readonly onToggle: (enabled: boolean) => void;
}

function PreferenceControls({ enabled, saving, error, onToggle }: PreferenceControlsProps) {
  return (
    <div className="flex flex-col gap-2 border-t border-rule pt-4">
      <label className="flex items-start gap-3 text-sm text-ink">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={enabled ?? false}
          disabled={enabled === null || saving}
          onChange={(event) => {
            onToggle(event.target.checked);
          }}
        />
        <span className="flex flex-col">
          <span className="font-medium">Email me when a run needs attention</span>
          <span className="text-xs text-ink-2">
            Uses each task's notification level and combines alerts into a digest.
          </span>
        </span>
      </label>
      {error ? (
        <p role="alert" className="m-0 text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function RunNotificationEmailPreference() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetchEmailPreference({ signal: controller.signal })
      .then(setEnabled)
      .catch((loadError: unknown) => {
        if (!controller.signal.aborted) {
          setEmailError(loadError instanceof Error ? loadError.message : "Could not load run email settings.");
        }
      });
    return () => {
      controller.abort();
    };
  }, []);

  async function toggle(nextEnabled: boolean): Promise<void> {
    setSaving(true);
    setEmailError(null);
    try {
      setEnabled(
        await fetchEmailPreference({
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: nextEnabled }),
        }),
      );
    } catch (saveError) {
      setEmailError(saveError instanceof Error ? saveError.message : "Could not save run email settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <PreferenceControls
      enabled={enabled}
      saving={saving}
      error={emailError}
      onToggle={(nextEnabled) => {
        void toggle(nextEnabled);
      }}
    />
  );
}
