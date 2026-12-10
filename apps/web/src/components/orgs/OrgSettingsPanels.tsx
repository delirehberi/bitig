import { useState, type SyntheticEvent } from "react";
import { useRunProfiles } from "../../domain/run-profiles";
import { AiRouterSection } from "./AiRouterSection";
import { RoleMetricsSection } from "./RoleMetricsSection";
import { RoleRoutingSection } from "./RoleRoutingSection";
import { RoleTransitionsSection } from "./RoleTransitionsSection";
import { ModelLevelsSection } from "./model-levels/ModelLevelsSection";
import { OrgDeleteSection, OrgExportSection, OrgGeneralSection } from "./OrgSettingsSections";
import { RolesSection } from "./roles/RolesSection";
import { TaskLevelsEditor } from "./TaskLevelsEditor";

interface OrgSettingsPanelsProps {
  readonly tab: string;
  readonly slug: string;
  readonly name: string;
  readonly newSlug: string;
  readonly canManage: boolean;
  readonly isOwner: boolean;
  readonly isActiveOrg: boolean;
  readonly saving: boolean;
  readonly exporting: boolean;
  readonly confirmSlug: string;
  readonly deleting: boolean;
  readonly onNameChange: (name: string) => void;
  readonly onSlugChange: (slug: string) => void;
  readonly onSave: (event: SyntheticEvent<HTMLFormElement>) => void;
  readonly onExport: () => void;
  readonly onConfirmSlugChange: (value: string) => void;
  readonly onDelete: (event: SyntheticEvent<HTMLFormElement>) => void;
}

function GeneralPanel(props: OrgSettingsPanelsProps) {
  return (
    <OrgGeneralSection
      name={props.name}
      newSlug={props.newSlug}
      canManage={props.canManage}
      saving={props.saving}
      onNameChange={props.onNameChange}
      onSlugChange={props.onSlugChange}
      onSubmit={props.onSave}
    />
  );
}

function ModelsPanel({ slug, isActiveOrg }: OrgSettingsPanelsProps) {
  const { setLevels } = useRunProfiles();
  const [levelsRevision, setLevelsRevision] = useState(0);
  return (
    <>
      <TaskLevelsEditor
        orgSlug={slug}
        onSaved={(saved) => {
          setLevelsRevision((revision) => revision + 1);
          if (isActiveOrg) setLevels(saved.levels);
        }}
      />
      <ModelLevelsSection key={levelsRevision} orgSlug={slug} isActiveOrg={isActiveOrg} />
      <AiRouterSection orgSlug={slug} />
    </>
  );
}

function RolesPanel({ slug, isOwner }: OrgSettingsPanelsProps) {
  return (
    <>
      <RolesSection orgSlug={slug} canEdit={isOwner} />
      <RoleMetricsSection orgSlug={slug} />
      {isOwner && <RoleRoutingSection orgSlug={slug} />}
      {isOwner && <RoleTransitionsSection orgSlug={slug} />}
    </>
  );
}

function DataPanel(props: OrgSettingsPanelsProps) {
  return (
    <>
      <OrgExportSection exporting={props.exporting} onExport={props.onExport} />
      <OrgDeleteSection
        slug={props.slug}
        confirmSlug={props.confirmSlug}
        deleting={props.deleting}
        onConfirmSlugChange={props.onConfirmSlugChange}
        onSubmit={props.onDelete}
      />
    </>
  );
}

export function OrgSettingsPanels(props: OrgSettingsPanelsProps) {
  let panel = null;
  if (props.tab === "general") panel = <GeneralPanel {...props} />;
  if (props.tab === "models" && props.isOwner) panel = <ModelsPanel {...props} />;
  if (props.tab === "roles") panel = <RolesPanel {...props} />;
  if (props.tab === "data" && props.canManage) panel = <DataPanel {...props} />;

  return (
    <div id={`org-settings-panel-${props.tab}`} role="tabpanel" aria-labelledby={`org-settings-tab-${props.tab}`}>
      {panel}
    </div>
  );
}
