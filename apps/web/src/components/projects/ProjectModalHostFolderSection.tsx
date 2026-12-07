import {
  HOST_PROJECTS_ROOT_CONTAINER,
  HOST_PROJECTS_ROOT_USER,
  suggestHostFolderPath,
  type HostFolderCheckResult,
  type T3HostConnectionStatus,
} from "@bitig/core";
import { AlertTriangle, CheckCircle2, Server } from "lucide-react";
import type { useHostFolderDraft } from "./useProjectModalForm";

const HOST_FOLDER_ROOTS = [HOST_PROJECTS_ROOT_USER, HOST_PROJECTS_ROOT_CONTAINER] as const;

function formatHostOptionLabel(host: T3HostConnectionStatus): string {
  const title = host.label?.trim() ? host.label.trim() : host.mcpUrl || host.id;
  return `${title} (${host.projectsRoot})`;
}

interface HostSelectorProps {
  readonly hosts: readonly T3HostConnectionStatus[];
  readonly effectiveHostId: string;
  readonly isSubmitting: boolean;
  readonly onSelectHost: (hostId: string) => void;
}

function HostSelectorField({
  hosts,
  effectiveHostId,
  isSubmitting,
  onSelectHost,
}: HostSelectorProps) {
  return (
    <div>
      <label htmlFor="project-t3-host" className="flex items-center gap-1.5 text-xs font-semibold text-ink-2">
        <Server size={13} aria-hidden="true" className="text-accent-ink" />
        T3 host
      </label>
      <select
        id="project-t3-host"
        value={effectiveHostId}
        onChange={(e) => {
          onSelectHost(e.target.value);
        }}
        disabled={isSubmitting}
        className="mt-1 w-full rounded-md border border-rule bg-paper px-3 py-2 text-xs text-ink focus-visible:outline-focus"
      >
        {hosts.map((host) => (
          <option key={host.id} value={host.id}>
            {formatHostOptionLabel(host)}
          </option>
        ))}
      </select>
    </div>
  );
}

interface FolderSuggestionsRowProps {
  readonly name: string;
  readonly selectedHost: T3HostConnectionStatus | undefined;
  readonly isSubmitting: boolean;
  readonly onSelectSuggestion: (suggestion: string) => void;
}

function FolderSuggestionsRow({
  name,
  selectedHost,
  isSubmitting,
  onSelectSuggestion,
}: FolderSuggestionsRowProps) {
  if (name.trim() === "") return null;
  const roots = selectedHost
    ? Array.from(new Set([selectedHost.projectsRoot, ...HOST_FOLDER_ROOTS]))
    : HOST_FOLDER_ROOTS;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {roots.map((root) => {
        const suggestion = suggestHostFolderPath(root, name);
        if (suggestion === "") return null;
        return (
          <button
            key={root}
            type="button"
            onClick={() => {
              onSelectSuggestion(suggestion);
            }}
            disabled={isSubmitting}
            className="rounded-sm border border-rule bg-paper px-2 py-0.5 font-mono text-xs text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink"
          >
            {suggestion}
          </button>
        );
      })}
    </div>
  );
}

function FolderCheckStatusBanner({ folderCheck }: { readonly folderCheck: HostFolderCheckResult }) {
  const isConflict = Boolean(folderCheck.mappedProjectId);
  return (
    <div
      role={isConflict ? "alert" : "status"}
      className={`mt-2 flex items-start gap-1.5 rounded-md border px-2.5 py-1.5 text-xs ${
        isConflict
          ? "border-danger/30 bg-danger-soft text-danger"
          : "border-accent/30 bg-accent-soft text-accent-ink"
      }`}
    >
      {isConflict ? (
        <>
          <AlertTriangle size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>
            This folder is already registered in T3 and bound to another Bitig project. Choose a different folder or detach the other project first.
          </span>
        </>
      ) : folderCheck.t3Project ? (
        <>
          <CheckCircle2 size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>
            Already registered in T3 as <strong>{folderCheck.t3Project.title}</strong>; creating the project will link to it.
          </span>
        </>
      ) : (
        <>
          <CheckCircle2 size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>Folder is available to register on the selected host.</span>
        </>
      )}
    </div>
  );
}

interface FolderCheckFeedbackProps {
  readonly folderCheckError: string | null;
  readonly folderCheck: HostFolderCheckResult | null;
}

function FolderCheckFeedback({ folderCheckError, folderCheck }: FolderCheckFeedbackProps) {
  return (
    <>
      {folderCheckError && (
        <div
          role="alert"
          className="mt-2 flex items-start gap-1.5 rounded-md border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-xs text-danger"
        >
          <AlertTriangle size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{folderCheckError}</span>
        </div>
      )}
      {folderCheck && <FolderCheckStatusBanner folderCheck={folderCheck} />}
    </>
  );
}

interface FolderPathFieldProps {
  readonly name: string;
  readonly isSubmitting: boolean;
  readonly hostDraft: ReturnType<typeof useHostFolderDraft>;
}

function FolderPathLabelRow({
  isSubmitting,
  hostDraft,
}: Pick<FolderPathFieldProps, "isSubmitting" | "hostDraft">) {
  return (
    <div className="flex items-center justify-between gap-2">
      <label htmlFor="project-host-folder" className="block text-xs font-semibold text-ink-2">
        Folder on T3 host
      </label>
      {hostDraft.displayedFolderPath.trim() !== "" && (
        <button
          type="button"
          onClick={() => {
            void hostDraft.checkFolder();
          }}
          disabled={isSubmitting || hostDraft.isCheckingFolder}
          className="rounded-sm border border-rule bg-paper px-2 py-0.5 text-2xs font-semibold text-ink-2 hover:bg-paper-3 disabled:opacity-50"
        >
          {hostDraft.isCheckingFolder ? "Checking\u2026" : "Check folder"}
        </button>
      )}
    </div>
  );
}

function FolderPathField({ name, isSubmitting, hostDraft }: FolderPathFieldProps) {
  const placeholderRoot = hostDraft.selectedHost?.projectsRoot ?? HOST_PROJECTS_ROOT_USER;
  const placeholder = suggestHostFolderPath(placeholderRoot, name) || "e.g. ~/www/website-redesign";
  return (
    <div>
      <FolderPathLabelRow isSubmitting={isSubmitting} hostDraft={hostDraft} />
      <input
        id="project-host-folder"
        type="text"
        value={hostDraft.displayedFolderPath}
        onChange={(e) => {
          hostDraft.changeFolderPath(e.target.value);
        }}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        aria-describedby="project-host-folder-hint"
        className="mt-1 w-full rounded-md border border-rule bg-paper px-3 py-2 font-mono text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
        disabled={isSubmitting}
      />
      <FolderSuggestionsRow
        name={name}
        selectedHost={hostDraft.selectedHost}
        isSubmitting={isSubmitting}
        onSelectSuggestion={hostDraft.changeFolderPath}
      />
      <FolderCheckFeedback
        folderCheckError={hostDraft.folderCheckError}
        folderCheck={hostDraft.folderCheck}
      />
      <p id="project-host-folder-hint" className="m-0 mt-1.5 text-xs text-ink-3">
        The repository must already be cloned at an existing folder on the host ({HOST_PROJECTS_ROOT_USER} on
        your own host, {HOST_PROJECTS_ROOT_CONTAINER} on containers; Git cloning from the web UI is deferred).
        Bitig registers the folder with T3 and never creates or deletes files. Leave empty to link it later.
      </p>
    </div>
  );
}

interface ProjectModalHostFolderSectionProps {
  readonly hosts: readonly T3HostConnectionStatus[] | undefined;
  readonly isHostsLoading: boolean;
  readonly name: string;
  readonly isSubmitting: boolean;
  readonly hostDraft: ReturnType<typeof useHostFolderDraft>;
}

export function ProjectModalHostFolderSection({
  hosts,
  isHostsLoading,
  name,
  isSubmitting,
  hostDraft,
}: ProjectModalHostFolderSectionProps) {
  const hasHostList = hosts !== undefined && hosts.length > 0;
  return (
    <div className="flex flex-col gap-3 rounded-md border border-rule bg-paper-2 p-3">
      {isHostsLoading && (
        <p role="status" className="m-0 text-xs text-ink-3">
          Loading T3 hosts…
        </p>
      )}
      {hasHostList && (
        <HostSelectorField
          hosts={hosts}
          effectiveHostId={hostDraft.effectiveHostId}
          isSubmitting={isSubmitting}
          onSelectHost={hostDraft.selectHost}
        />
      )}
      {hostDraft.selectedHost?.expired && (
        <div
          role="alert"
          className="flex items-center gap-1.5 rounded-md border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-xs text-danger"
        >
          <AlertTriangle size={13} aria-hidden="true" />
          <span>
            OAuth token for this host has expired. Reauthorise it in Settings before registering a folder.
          </span>
        </div>
      )}
      <FolderPathField name={name} isSubmitting={isSubmitting} hostDraft={hostDraft} />
    </div>
  );
}
