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

function PublicProfileForm(props: PublicProfileFormProps) {
  return (
    <form onSubmit={props.onSubmit} className="flex flex-col gap-4">
      <div>
        <label htmlFor="profile-display-name" className="block text-xs font-semibold text-ink-2">
          Display name
        </label>
        <input
          id="profile-display-name"
          type="text"
          required
          value={props.displayName}
          onChange={(e) => {
            props.onDisplayNameChange(e.target.value);
          }}
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink"
          disabled={props.saving}
        />
      </div>
      <div>
        <label htmlFor="profile-username" className="block text-xs font-semibold text-ink-2">
          Username
        </label>
        <input
          id="profile-username"
          type="text"
          required
          value={props.username}
          onChange={(e) => {
            props.onUsernameChange(e.target.value);
          }}
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 font-mono text-sm text-ink"
          disabled={props.saving}
        />
      </div>
      <div>
        <label htmlFor="profile-avatar-url" className="block text-xs font-semibold text-ink-2">
          Avatar URL <span className="font-normal text-ink-3">(optional)</span>
        </label>
        <input
          id="profile-avatar-url"
          type="url"
          placeholder="https://example.com/avatar.png"
          value={props.avatarUrl}
          onChange={(e) => {
            props.onAvatarUrlChange(e.target.value);
          }}
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink"
          disabled={props.saving}
        />
      </div>
      <div className="flex justify-end">
        <button
          type="submit"
          disabled={props.saving}
          className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
        >
          <Save size={14} aria-hidden="true" />
          {props.saving ? "Saving\u2026" : "Save changes"}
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

export function ProfileEditView() {
  const { profile, refreshAuth, expire } = useAuth();
  const state = usePublicProfileState(profile, refreshAuth);

  return (
    <div className="mx-auto max-w-2xl">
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

      <section className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs">
        <h2 className="m-0 mb-4 font-display text-base font-bold text-ink">Public profile</h2>
        {state.error && (
          <div
            role="alert"
            className="mb-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger"
          >
            {state.error}
          </div>
        )}
        {state.message && (
          <div
            role="status"
            className="mb-4 flex items-center gap-1.5 rounded-md border border-ok/30 bg-paper-2 px-3 py-2 text-xs font-medium text-ink"
          >
            <Check size={14} aria-hidden="true" className="text-ok" />
            {state.message}
          </div>
        )}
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
