import { Check, Save } from "lucide-react";
import { useState, type SyntheticEvent } from "react";
import { useAuth } from "../../auth/useAuth";
import { Link } from "../../routing/Link";
import { hrefFor } from "../../routing/router";
import { isNostrAccount, updateMyProfile } from "../../services/multi-user";
import { ProfileDeleteSection } from "./ProfileDeleteSection";
import { ProfileEmailSection } from "./ProfileEmailSection";
import { ProfileNostrSection } from "./ProfileNostrSection";

interface PublicProfileFormProps {
  readonly displayName: string;
  readonly username: string;
  readonly avatarUrl: string;
  readonly saving: boolean;
  readonly onDisplayNameChange: (v: string) => void;
  readonly onUsernameChange: (v: string) => void;
  readonly onAvatarUrlChange: (v: string) => void;
  readonly onSubmit: (e: SyntheticEvent<HTMLFormElement>) => void;
}

function ProfileTextField({
  id,
  label,
  hint,
  type = "text",
  required,
  placeholder,
  mono,
  value,
  disabled,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly hint?: string | undefined;
  readonly type?: "text" | "url" | undefined;
  readonly required?: boolean | undefined;
  readonly placeholder?: string | undefined;
  readonly mono?: boolean | undefined;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-semibold text-ink-2">
        {label} {hint && <span className="font-normal text-ink-3">{hint}</span>}
      </label>
      <input
        id={id}
        type={type}
        required={required}
        placeholder={placeholder}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        className={`mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink${mono ? " font-mono" : ""}`}
        disabled={disabled}
      />
    </div>
  );
}

function PublicProfileForm(props: PublicProfileFormProps) {
  return (
    <form onSubmit={props.onSubmit} className="flex flex-col gap-4">
      <ProfileTextField
        id="profile-display-name"
        label="Display name"
        required
        value={props.displayName}
        disabled={props.saving}
        onChange={props.onDisplayNameChange}
      />
      <ProfileTextField
        id="profile-username"
        label="Username"
        required
        mono
        value={props.username}
        disabled={props.saving}
        onChange={props.onUsernameChange}
      />
      <ProfileTextField
        id="profile-avatar-url"
        label="Avatar URL"
        hint="(optional)"
        type="url"
        placeholder="https://example.com/avatar.png"
        value={props.avatarUrl}
        disabled={props.saving}
        onChange={props.onAvatarUrlChange}
      />
      <div className="flex justify-end">
        <button
          type="submit"
          disabled={props.saving}
          className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
        >
          <Save size={14} aria-hidden="true" />
          {props.saving ? "Saving…" : "Save changes"}
        </button>
      </div>
    </form>
  );
}

function usePublicProfileState(profile: ReturnType<typeof useAuth>["profile"], refreshAuth: () => Promise<void>) {
  const [displayName, setDisplayName] = useState(profile?.displayName ?? "");
  const [username, setUsername] = useState(profile?.username ?? "");
  const [avatarUrl, setAvatarUrl] = useState(profile?.avatarUrl ?? "");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSave(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      await updateMyProfile({
        displayName: displayName.trim(),
        username: username.trim(),
        avatarUrl: avatarUrl.trim() ? avatarUrl.trim() : null,
      });
      await refreshAuth();
      setMessage("Profile saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update profile");
    } finally {
      setSaving(false);
    }
  }

  return {
    displayName,
    setDisplayName,
    username,
    setUsername,
    avatarUrl,
    setAvatarUrl,
    saving,
    message,
    error,
    handleSave,
  };
}

function ProfileEditHeader() {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
      <div>
        <h1 className="m-0 font-display text-2xl font-bold text-ink">Edit Profile</h1>
        <p className="m-0 mt-1 text-sm text-ink-3">Update your display name, username, avatar, or email.</p>
      </div>
      <Link
        href={hrefFor({ name: "profile" })}
        className="rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs font-semibold text-ink-2 hover:text-ink"
      >
        Back to profile
      </Link>
    </div>
  );
}

function PublicProfileAlerts({ error, message }: { readonly error: string | null; readonly message: string | null }) {
  return (
    <>
      {error && (
        <div
          role="alert"
          className="mb-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger"
        >
          {error}
        </div>
      )}
      {message && (
        <div
          role="status"
          className="mb-4 flex items-center gap-1.5 rounded-md border border-ok/30 bg-paper-2 px-3 py-2 text-xs font-medium text-ink"
        >
          <Check size={14} aria-hidden="true" className="text-ok" />
          {message}
        </div>
      )}
    </>
  );
}

export function ProfileEditView() {
  const { profile, refreshAuth, expire } = useAuth();
  const state = usePublicProfileState(profile, refreshAuth);

  return (
    <div className="mx-auto max-w-2xl">
      <ProfileEditHeader />
      <section className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs">
        <h2 className="m-0 mb-4 font-display text-base font-bold text-ink">Public profile</h2>
        <PublicProfileAlerts error={state.error} message={state.message} />
        <PublicProfileForm
          displayName={state.displayName}
          username={state.username}
          avatarUrl={state.avatarUrl}
          saving={state.saving}
          onDisplayNameChange={state.setDisplayName}
          onUsernameChange={state.setUsername}
          onAvatarUrlChange={state.setAvatarUrl}
          onSubmit={(e) => void state.handleSave(e)}
        />
      </section>
      {profile && isNostrAccount(profile) && (
        <ProfileNostrSection
          profile={profile}
          refreshAuth={refreshAuth}
          onApplyFetchedFields={(before, result) => {
            if (result.updated.includes("displayName") && state.displayName === before.displayName)
              state.setDisplayName(result.user.displayName);
            if (result.updated.includes("avatarUrl") && state.avatarUrl === (before.avatarUrl ?? ""))
              state.setAvatarUrl(result.user.avatarUrl ?? "");
          }}
        />
      )}
      <ProfileEmailSection currentEmail={profile?.email} refreshAuth={refreshAuth} />
      <ProfileDeleteSection expire={expire} />
    </div>
  );
}
