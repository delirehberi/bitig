import { CloudDownload } from "lucide-react";
import { useState } from "react";
import type { useAuth } from "../../auth/useAuth";
import { syncProfileFromNostr, type NostrProfileField } from "../../services/multi-user";
import { formatNip05 } from "./nip05";

type UserProfile = NonNullable<ReturnType<typeof useAuth>["profile"]>;

const NOSTR_FIELD_LABELS: Record<NostrProfileField, string> = {
  displayName: "display name",
  avatarUrl: "avatar",
  nip05: "NIP-05",
};

function formatNostrResultMessage(result: Awaited<ReturnType<typeof syncProfileFromNostr>>): string {
  if (!result.found) return "No Nostr profile was found on the relays.";
  if (result.updated.length === 0) return "Your profile has no empty fields to fill, so nothing changed.";
  return `Filled from Nostr: ${result.updated.map((field) => NOSTR_FIELD_LABELS[field]).join(", ")}.`;
}

interface ProfileNostrSectionProps {
  readonly profile: UserProfile;
  readonly refreshAuth: () => Promise<void>;
  readonly onApplyFetchedFields: (
    before: UserProfile,
    result: Awaited<ReturnType<typeof syncProfileFromNostr>>,
  ) => void;
}

function useNostrSync({ profile, refreshAuth, onApplyFetchedFields }: ProfileNostrSectionProps) {
  const [nostrBusy, setNostrBusy] = useState(false);
  const [nostrMessage, setNostrMessage] = useState<string | null>(null);
  const [nostrError, setNostrError] = useState<string | null>(null);

  async function handleFetchFromNostr() {
    setNostrBusy(true);
    setNostrError(null);
    setNostrMessage(null);
    const before = profile;
    try {
      const result = await syncProfileFromNostr();
      onApplyFetchedFields(before, result);
      await refreshAuth();
      setNostrMessage(formatNostrResultMessage(result));
    } catch (err) {
      setNostrError(err instanceof Error ? err.message : "Could not fetch your Nostr profile");
    } finally {
      setNostrBusy(false);
    }
  }

  return { nostrBusy, nostrMessage, nostrError, handleFetchFromNostr };
}

export function ProfileNostrSection(props: ProfileNostrSectionProps) {
  const { nostrBusy, nostrMessage, nostrError, handleFetchFromNostr } = useNostrSync(props);

  return (
    <section
      aria-labelledby="profile-nostr-heading"
      className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <h2
        id="profile-nostr-heading"
        className="m-0 mb-2 flex items-center gap-2 font-display text-base font-bold text-ink"
      >
        <CloudDownload size={16} aria-hidden="true" className="text-accent-ink" />
        Nostr profile
      </h2>
      <p className="m-0 mb-4 text-xs text-ink-3">
        Fill empty fields (display name, avatar, verified NIP-05) from your Nostr profile. Fields you already set stay
        as they are.
        {props.profile.nip05 && (
          <>
            {" "}
            NIP-05: <strong className="font-semibold text-ink-2">{formatNip05(props.profile.nip05)}</strong>.
          </>
        )}
      </p>
      {nostrError && (
        <div
          role="alert"
          className="mb-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger"
        >
          {nostrError}
        </div>
      )}
      {nostrMessage && (
        <div role="status" className="mb-4 rounded-md border border-ok/30 bg-paper-2 px-3 py-2 text-xs text-ink">
          {nostrMessage}
        </div>
      )}
      <button
        type="button"
        onClick={() => void handleFetchFromNostr()}
        disabled={nostrBusy}
        className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-paper-2 px-3 py-2 text-xs font-semibold text-ink hover:bg-paper-3 disabled:opacity-50"
      >
        <CloudDownload size={14} aria-hidden="true" />
        {nostrBusy ? "Fetching\u2026" : "Fetch my profile from Nostr"}
      </button>
    </section>
  );
}
