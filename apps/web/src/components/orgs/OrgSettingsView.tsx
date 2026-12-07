import { useEffect, useState, type SyntheticEvent } from "react";
import { Building2, Check, Users } from "lucide-react";
import { useAuth } from "../../auth/useAuth";
import { Link } from "../../routing/Link";
import { hrefFor, navigate } from "../../routing/router";
import {
  deleteOrganisation,
  exportOrganisationData,
  getOrganisation,
  updateOrganisation,
} from "../../services/multi-user";
import { useRunProfiles } from "../../domain/run-profiles";
import { AiRouterSection } from "./AiRouterSection";
import { RoleMetricsSection } from "./RoleMetricsSection";
import { RoleRoutingSection } from "./RoleRoutingSection";
import { RoleTransitionsSection } from "./RoleTransitionsSection";
import { ModelLevelsSection } from "./model-levels/ModelLevelsSection";
import { OrgDeleteSection, OrgExportSection, OrgGeneralSection } from "./OrgSettingsSections";
import { RolesSection } from "./roles/RolesSection";
import { TaskLevelsEditor } from "./TaskLevelsEditor";

interface OrgSettingsViewProps {
  readonly slug: string;
}

function downloadBackupFile(slug: string, exported: unknown) {
  const blob = new Blob([JSON.stringify(exported, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `bitig-${slug}-backup.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

interface UseOrgGeneralStateOptions {
  readonly slug: string;
  readonly initialName: string;
  readonly initialSlug: string;
  readonly hasMembership: boolean;
}

function useOrgGeneralState({ slug, initialName, initialSlug, hasMembership }: UseOrgGeneralStateOptions) {
  const [name, setName] = useState(initialName);
  const [newSlug, setNewSlug] = useState(initialSlug);
  const [loading, setLoading] = useState(!hasMembership);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getOrganisation(slug)
      .then((res) => {
        if (!active) return;
        setName(res.organisation.name);
        setNewSlug(res.organisation.slug);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Could not load organisation");
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug]);

  return { name, setName, newSlug, setNewSlug, loading, error, setError };
}

interface UseOrgSaveOptions {
  readonly slug: string;
  readonly name: string;
  readonly newSlug: string;
  readonly canManage: boolean;
  readonly selectOrg: (slug: string) => void;
  readonly refreshAuth: () => Promise<void>;
  readonly setError: (err: string | null) => void;
}

function useOrgSaveAction(opts: UseOrgSaveOptions) {
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function handleSave(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!opts.canManage) return;
    setSaving(true);
    opts.setError(null);
    setMessage(null);
    try {
      const updated = await updateOrganisation(opts.slug, { name: opts.name.trim(), slug: opts.newSlug.trim() });
      opts.selectOrg(updated.organisation.slug);
      await opts.refreshAuth();
      setMessage("Organisation settings updated.");
      if (updated.organisation.slug !== opts.slug) {
        navigate(hrefFor({ name: "org_settings", slug: updated.organisation.slug }), { replace: true });
      }
    } catch (err) {
      opts.setError(err instanceof Error ? err.message : "Could not update organisation");
    } finally {
      setSaving(false);
    }
  }

  return { saving, message, handleSave };
}

function useOrgDangerAndExportActions(
  slug: string,
  refreshAuth: () => Promise<void>,
  setError: (err: string | null) => void,
) {
  const [exporting, setExporting] = useState(false);
  const [confirmSlug, setConfirmSlug] = useState("");
  const [deleting, setDeleting] = useState(false);

  async function handleExport() {
    setExporting(true);
    setError(null);
    try {
      downloadBackupFile(slug, await exportOrganisationData(slug));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not export organisation backup");
    } finally {
      setExporting(false);
    }
  }

  async function handleDelete(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (confirmSlug.trim() !== slug) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteOrganisation(slug);
      await refreshAuth();
      navigate(hrefFor({ name: "overview" }), { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete organisation");
      setDeleting(false);
    }
  }

  return { exporting, confirmSlug, setConfirmSlug, deleting, handleExport, handleDelete };
}

function OrgSettingsHeader({ slug }: { readonly slug: string }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
      <div>
        <h1 className="m-0 flex items-center gap-2 font-display text-2xl font-bold text-ink">
          <Building2 size={22} aria-hidden="true" className="text-accent-ink" />
          Organisation Settings
        </h1>
        <p className="m-0 mt-1 text-sm text-ink-3">
          Configure <span className="font-mono font-semibold text-ink-2">/{slug}</span>, export a backup, or delete the
          organisation.
        </p>
      </div>
      <Link
        href={hrefFor({ name: "org_members", slug })}
        className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs font-semibold text-ink-2 hover:text-ink"
      >
        <Users size={14} aria-hidden="true" />
        Manage members
      </Link>
    </div>
  );
}

interface OrgRunSectionsProps {
  readonly slug: string;
  readonly isOwner: boolean;
  readonly isActiveOrg: boolean;
}

/** Roles are visible to every member; the level and router editors are owner-only. */
function OrgRunSections({ slug, isOwner, isActiveOrg }: OrgRunSectionsProps) {
  const { setLevels } = useRunProfiles();
  const [levelsRevision, setLevelsRevision] = useState(0);
  return (
    <>
      {isOwner && (
        <TaskLevelsEditor
          orgSlug={slug}
          onSaved={(saved) => {
            setLevelsRevision((revision) => revision + 1);
            if (isActiveOrg) setLevels(saved.levels);
          }}
        />
      )}
      <RolesSection orgSlug={slug} canEdit={isOwner} />
      <RoleMetricsSection orgSlug={slug} />
      {isOwner && <ModelLevelsSection key={levelsRevision} orgSlug={slug} isActiveOrg={isActiveOrg} />}
      {isOwner && <AiRouterSection orgSlug={slug} />}
      {isOwner && <RoleRoutingSection orgSlug={slug} />}
      {isOwner && <RoleTransitionsSection orgSlug={slug} />}
    </>
  );
}

function OrgSettingsAlerts({ error, message }: { readonly error: string | null; readonly message: string | null }) {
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
          className="mb-4 flex items-center gap-1.5 rounded-md border border-ok/30 bg-paper-2 px-3 py-2 text-xs text-ink"
        >
          <Check size={14} aria-hidden="true" className="text-ok" />
          {message}
        </div>
      )}
    </>
  );
}

function resolveOrgSettingsContext(auth: ReturnType<typeof useAuth>, slug: string) {
  const membership = auth.memberships.find((m) => m.organisation.slug === slug);
  const isOwner = membership?.role === "owner";
  return {
    canManage: auth.isAdmin || isOwner,
    isOwner,
    isActiveOrg: auth.currentOrg?.slug === slug,
    initialName: membership?.organisation.name ?? "",
    initialSlug: membership?.organisation.slug ?? slug,
    hasMembership: Boolean(membership),
  };
}

export function OrgSettingsView({ slug }: OrgSettingsViewProps) {
  const auth = useAuth();
  const ctx = resolveOrgSettingsContext(auth, slug);
  const general = useOrgGeneralState({
    slug,
    initialName: ctx.initialName,
    initialSlug: ctx.initialSlug,
    hasMembership: ctx.hasMembership,
  });
  const save = useOrgSaveAction({
    slug,
    name: general.name,
    newSlug: general.newSlug,
    canManage: ctx.canManage,
    selectOrg: auth.selectOrg,
    refreshAuth: auth.refreshAuth,
    setError: general.setError,
  });
  const extra = useOrgDangerAndExportActions(slug, auth.refreshAuth, general.setError);

  if (general.loading) return <p className="text-sm text-ink-3">Loading organisation settings…</p>;

  return (
    <div className="mx-auto max-w-2xl">
      <OrgSettingsHeader slug={slug} />
      <OrgSettingsAlerts error={general.error} message={save.message} />
      <OrgGeneralSection
        name={general.name}
        newSlug={general.newSlug}
        canManage={ctx.canManage}
        saving={save.saving}
        onNameChange={general.setName}
        onSlugChange={general.setNewSlug}
        onSubmit={(e) => void save.handleSave(e)}
      />
      <OrgRunSections slug={slug} isOwner={ctx.isOwner} isActiveOrg={ctx.isActiveOrg} />
      {ctx.canManage && (
        <>
          <OrgExportSection exporting={extra.exporting} onExport={() => void extra.handleExport()} />
          <OrgDeleteSection
            slug={slug}
            confirmSlug={extra.confirmSlug}
            deleting={extra.deleting}
            onConfirmSlugChange={extra.setConfirmSlug}
            onSubmit={(e) => void extra.handleDelete(e)}
          />
        </>
      )}
    </div>
  );
}
