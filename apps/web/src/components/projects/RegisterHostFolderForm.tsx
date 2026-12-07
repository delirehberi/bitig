import {
  HOST_PROJECTS_ROOT_USER,
  suggestHostFolderPath,
  type Project,
  type T3HostConnectionStatus,
} from "@bitig/core";
import {
  HOST_FOLDER_ROOTS,
  formatHostName,
  type useProjectHostFolderController,
} from "./useProjectHostFolderController";

type Controller = ReturnType<typeof useProjectHostFolderController>;

interface FolderSuggestionsRowProps {
  readonly projectName: string;
  readonly selectedHost: T3HostConnectionStatus | undefined;
  readonly disabled: boolean;
  readonly onPickPath: (suggestion: string) => void;
}

function FolderSuggestionsRow({ projectName, selectedHost, disabled, onPickPath }: FolderSuggestionsRowProps) {
  const roots = selectedHost
    ? Array.from(new Set([selectedHost.projectsRoot, ...HOST_FOLDER_ROOTS]))
    : HOST_FOLDER_ROOTS;

  return (
    <div className="flex flex-wrap gap-1">
      {roots.map((root) => {
        const suggestion = suggestHostFolderPath(root, projectName);
        if (suggestion === "") return null;
        return (
          <button
            key={root}
            type="button"
            onClick={() => {
              onPickPath(suggestion);
            }}
            disabled={disabled}
            className="rounded-sm border border-rule px-2 py-0.5 font-mono text-2xs text-ink-2 hover:bg-paper-2"
          >
            {suggestion}
          </button>
        );
      })}
    </div>
  );
}

function RegisterHostSelect({
  hostSelectId,
  hosts,
  ctrl,
}: {
  readonly hostSelectId: string;
  readonly hosts: readonly T3HostConnectionStatus[];
  readonly ctrl: Controller;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={hostSelectId} className="text-xs font-semibold text-ink-2">
        T3 host
      </label>
      <select
        id={hostSelectId}
        value={ctrl.effectiveHostId}
        onChange={(e) => {
          ctrl.selectHost(e.target.value);
        }}
        disabled={ctrl.isBusy}
        className="rounded-md border border-rule bg-paper-2 px-2.5 py-1.5 text-xs text-ink focus-visible:outline-focus"
      >
        {hosts.map((host) => (
          <option key={host.id} value={host.id}>
            {formatHostName(host)} ({host.projectsRoot})
          </option>
        ))}
      </select>
    </div>
  );
}

interface RegisterHostFolderFormProps {
  readonly project: Project;
  readonly hosts: readonly T3HostConnectionStatus[] | undefined;
  readonly ctrl: Controller;
}

function RegisterFolderInputRow({
  inputId,
  placeholder,
  ctrl,
}: {
  readonly inputId: string;
  readonly placeholder: string;
  readonly ctrl: Controller;
}) {
  return (
    <>
      <label htmlFor={inputId} className="text-xs font-semibold text-ink-2">
        Folder on T3 host
      </label>
      <div className="flex gap-2">
        <input
          id={inputId}
          type="text"
          value={ctrl.displayedPath}
          onChange={(e) => {
            ctrl.editPath(e.target.value);
          }}
          placeholder={placeholder}
          spellCheck={false}
          autoComplete="off"
          disabled={ctrl.isBusy}
          className="min-w-0 flex-1 rounded-md border border-rule bg-paper-2 px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-ink-3 focus-visible:outline-focus"
        />
        <button
          type="submit"
          disabled={ctrl.isBusy || ctrl.displayedPath === ""}
          className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper disabled:cursor-not-allowed disabled:opacity-50"
        >
          {ctrl.isBusy ? "Registering…" : "Register"}
        </button>
      </div>
    </>
  );
}

export function RegisterHostFolderForm({ project, hosts, ctrl }: RegisterHostFolderFormProps) {
  const root = ctrl.selectedHost?.projectsRoot ?? HOST_PROJECTS_ROOT_USER;
  const placeholder = suggestHostFolderPath(root, project.name) || "e.g. ~/www/my-project";

  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        void ctrl.register();
      }}
    >
      {hosts && hosts.length > 0 && (
        <RegisterHostSelect hostSelectId={`project-host-select-${project.id}`} hosts={hosts} ctrl={ctrl} />
      )}
      <RegisterFolderInputRow
        inputId={`project-host-folder-${project.id}`}
        placeholder={placeholder}
        ctrl={ctrl}
      />
      <FolderSuggestionsRow
        projectName={project.name}
        selectedHost={ctrl.selectedHost}
        disabled={ctrl.isBusy}
        onPickPath={ctrl.editPath}
      />
      <p className="m-0 text-2xs text-ink-3">
        The repository must already be cloned at this existing folder on the host (Git cloning UI is deferred). Bitig
        registers it with T3 and never creates or deletes files.
      </p>
    </form>
  );
}
