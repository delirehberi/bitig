import type { SyntheticEvent } from "react";
import { AlertTriangle, Download, Save } from "lucide-react";

interface OrgGeneralSectionProps {
  readonly name: string;
  readonly newSlug: string;
  readonly canManage: boolean;
  readonly saving: boolean;
  readonly onNameChange: (name: string) => void;
  readonly onSlugChange: (slug: string) => void;
  readonly onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void;
}

interface OrgTextFieldProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly mono?: boolean | undefined;
  readonly onChange: (next: string) => void;
}

function OrgTextField({ id, label, value, disabled, mono, onChange }: OrgTextFieldProps) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-semibold text-ink-2">
        {label}
      </label>
      <input
        id={id}
        type="text"
        required
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        className={`mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink ${mono ? "font-mono" : ""}`}
        disabled={disabled}
      />
    </div>
  );
}

export function OrgGeneralSection(props: OrgGeneralSectionProps) {
  const disabled = !props.canManage || props.saving;
  return (
    <section className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs">
      <h2 className="m-0 mb-4 font-display text-base font-bold text-ink">General</h2>
      <form onSubmit={props.onSubmit} className="flex flex-col gap-4">
        <OrgTextField
          id="org-settings-name"
          label="Organisation name"
          value={props.name}
          disabled={disabled}
          onChange={props.onNameChange}
        />
        <OrgTextField
          id="org-settings-slug"
          label="URL slug"
          value={props.newSlug}
          disabled={disabled}
          mono
          onChange={props.onSlugChange}
        />
        {props.canManage ? (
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
        ) : (
          <p className="m-0 text-xs text-ink-3">Only organisation owners can rename or change the URL slug.</p>
        )}
      </form>
    </section>
  );
}

interface OrgExportSectionProps {
  readonly exporting: boolean;
  readonly onExport: () => void;
}

export function OrgExportSection({ exporting, onExport }: OrgExportSectionProps) {
  return (
    <section className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs">
      <h2 className="m-0 mb-2 font-display text-base font-bold text-ink">Export organisation data</h2>
      <p className="m-0 mb-4 text-xs text-ink-3">
        Download a complete JSON snapshot of this organisation&apos;s projects, tasks, comments, checkpoints,
        attachments, webhooks, and memberships.
      </p>
      <button
        type="button"
        disabled={exporting}
        onClick={onExport}
        className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-paper-2 px-4 py-2 text-xs font-semibold text-ink hover:bg-paper-3 disabled:opacity-50"
      >
        <Download size={14} aria-hidden="true" />
        {exporting ? "Preparing export\u2026" : "Export JSON backup"}
      </button>
    </section>
  );
}

interface OrgDeleteSectionProps {
  readonly slug: string;
  readonly confirmSlug: string;
  readonly deleting: boolean;
  readonly onConfirmSlugChange: (value: string) => void;
  readonly onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void;
}

export function OrgDeleteSection(props: OrgDeleteSectionProps) {
  return (
    <section className="rounded-lg border border-danger/30 bg-paper p-6 shadow-xs">
      <h2 className="m-0 mb-2 flex items-center gap-2 font-display text-base font-bold text-danger">
        <AlertTriangle size={16} aria-hidden="true" />
        Delete organisation
      </h2>
      <p className="m-0 mb-4 text-xs text-ink-3">
        Soft-deleting this organisation archives it and hides its projects and tasks from all members. Type{" "}
        <code className="font-mono font-semibold text-ink">{props.slug}</code> below to confirm.
      </p>
      <form onSubmit={props.onSubmit} className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <label htmlFor="org-delete-confirm" className="block text-xs font-semibold text-ink-2">
            Confirm organisation slug
          </label>
          <input
            id="org-delete-confirm"
            type="text"
            placeholder={props.slug}
            value={props.confirmSlug}
            onChange={(e) => {
              props.onConfirmSlugChange(e.target.value);
            }}
            className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 font-mono text-sm text-ink"
            disabled={props.deleting}
          />
        </div>
        <button
          type="submit"
          disabled={props.deleting || props.confirmSlug.trim() !== props.slug}
          className="rounded-md bg-danger px-4 py-2 text-xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
        >
          {props.deleting ? "Deleting\u2026" : "Delete organisation"}
        </button>
      </form>
    </section>
  );
}
