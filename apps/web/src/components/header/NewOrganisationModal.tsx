import { useState, type SyntheticEvent } from "react";
import { hrefFor, navigate } from "../../routing/router";
import { trackEvent } from "../../services/analytics";
import { createOrganisation } from "../../services/multi-user";

interface NewOrganisationModalProps {
  readonly onClose: () => void;
  readonly selectOrg: (slug: string) => void;
  readonly refreshAuth: () => Promise<void>;
}

function useCreateOrgForm({ onClose, selectOrg, refreshAuth }: NewOrganisationModalProps) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  async function handleSubmit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Organisation name is required");
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const trimmedSlug = slug.trim();
      const created = await createOrganisation({ name: trimmedName, ...(trimmedSlug ? { slug: trimmedSlug } : {}) });
      trackEvent("org_created", { source: "settings" });
      selectOrg(created.organisation.slug);
      await refreshAuth();
      onClose();
      navigate(hrefFor({ name: "overview" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create organisation");
    } finally {
      setCreating(false);
    }
  }

  return { name, setName, slug, setSlug, error, creating, handleSubmit };
}

function NewOrgFormActions({ creating, onCancel }: { readonly creating: boolean; readonly onCancel: () => void }) {
  return (
    <div className="mt-2 flex justify-end gap-2">
      <button
        type="button"
        onClick={onCancel}
        className="rounded-md border border-rule px-3 py-1.5 text-xs font-medium text-ink-2"
      >
        Cancel
      </button>
      <button
        type="submit"
        disabled={creating}
        className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper"
      >
        {creating ? "Creating\u2026" : "Create"}
      </button>
    </div>
  );
}

function NewOrgForm({
  form,
  onCancel,
}: {
  readonly form: ReturnType<typeof useCreateOrgForm>;
  readonly onCancel: () => void;
}) {
  return (
    <form onSubmit={(e) => void form.handleSubmit(e)} className="flex flex-col gap-3">
      <div>
        <label htmlFor="modal-org-name" className="block text-xs font-semibold text-ink-2">
          Name
        </label>
        <input
          id="modal-org-name"
          type="text"
          required
          autoFocus
          placeholder="Acme Studio"
          value={form.name}
          onChange={(e) => {
            form.setName(e.target.value);
          }}
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink"
          disabled={form.creating}
        />
      </div>
      <div>
        <label htmlFor="modal-org-slug" className="block text-xs font-semibold text-ink-2">
          Slug <span className="font-normal text-ink-3">(optional)</span>
        </label>
        <input
          id="modal-org-slug"
          type="text"
          placeholder="acme-studio"
          value={form.slug}
          onChange={(e) => {
            form.setSlug(e.target.value);
          }}
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 font-mono text-sm text-ink"
          disabled={form.creating}
        />
      </div>
      <NewOrgFormActions creating={form.creating} onCancel={onCancel} />
    </form>
  );
}

export function NewOrganisationModal(props: NewOrganisationModalProps) {
  const form = useCreateOrgForm(props);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-org-modal-title"
      className="fixed inset-0 z-modal flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs"
      onClick={props.onClose}
    >
      <div
        className="w-full max-w-sm rounded-lg border border-rule bg-paper p-6 shadow-lg"
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        <h2 id="new-org-modal-title" className="m-0 mb-3 font-display text-lg font-bold text-ink">
          New Organisation
        </h2>
        {form.error && (
          <div
            role="alert"
            className="mb-3 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger"
          >
            {form.error}
          </div>
        )}
        <NewOrgForm form={form} onCancel={props.onClose} />
      </div>
    </div>
  );
}
