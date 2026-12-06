import type { OrganisationRole, Project, StorageMode, T3HostKind } from "@bitig/core";

export interface SettingsViewProps {
  readonly mode: StorageMode;
  readonly projects: readonly Project[];
  readonly role?: OrganisationRole | undefined;
}

export interface HostUpdateInput {
  label?: string | null;
  kind?: T3HostKind;
  projectsRoot?: string;
}

export interface ConnectHostInput {
  readonly mcpUrl: string;
  readonly label: string;
  readonly kind: T3HostKind;
  readonly projectsRoot: string;
}

export type SetMessage = (message: string | null) => void;
