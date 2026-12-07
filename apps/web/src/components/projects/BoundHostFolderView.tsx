import { ArrowRightLeft, FolderOpen, Server, Unlink } from "lucide-react";
import {
  HOST_PROJECTS_ROOT_USER,
  suggestHostFolderPath,
  type Project,
  type T3HostConnectionStatus,
  type T3ProjectMapping,
} from "@bitig/core";
import { formatHostName, type useProjectHostFolderController } from "./useProjectHostFolderController";

const ICON_SIZE = 12;

type Controller = ReturnType<typeof useProjectHostFolderController>;

interface BoundHeaderProps {
  readonly mapping: T3ProjectMapping;
  readonly boundHost: T3HostConnectionStatus | undefined;
  readonly hasHostList: boolean;
  readonly hasActiveSessions: boolean;
  readonly ctrl: Controller;
}

function BoundHostActionButtons({
  hasHostList,
  hasActiveSessions,
  ctrl,
}: Pick<BoundHeaderProps, "hasHostList" | "hasActiveSessions" | "ctrl">) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {hasHostList && (
        <button
          type="button"
          onClick={() => {
            ctrl.startReattach();
          }}
          disabled={ctrl.isBusy || hasActiveSessions}
          className="inline-flex items-center gap-1 rounded-md border border-rule px-2 py-0.5 text-2xs text-ink-2 hover:bg-paper-2 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <ArrowRightLeft size={11} aria-hidden="true" />
          Reattach on another host
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          ctrl.setConfirmingUnregister(true);
          ctrl.setIsReattaching(false);
          ctrl.setNotice(null);
        }}
        disabled={ctrl.isBusy || hasActiveSessions}
        className="inline-flex items-center gap-1 rounded-md border border-rule px-2 py-0.5 text-2xs text-ink-2 hover:bg-paper-2 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Unlink size={11} aria-hidden="true" />
        Unregister folder
      </button>
    </div>
  );
}

function BoundHostHeader({ mapping, boundHost, hasHostList, hasActiveSessions, ctrl }: BoundHeaderProps) {
  const hostBadge = boundHost ? formatHostName(boundHost) : mapping.hostId;
  const showActions = !ctrl.confirmingUnregister && !ctrl.isReattaching;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <FolderOpen size={ICON_SIZE} aria-hidden="true" />
        <span>
          Linked to T3 project <strong className="font-semibold text-ink">{mapping.t3ProjectTitle}</strong>
        </span>
        {hostBadge && (
          <span
            data-testid="project-bound-host-badge"
            className="inline-flex items-center gap-1 rounded-xs border border-rule bg-paper-2 px-1.5 py-0.5 font-mono text-2xs text-ink"
          >
            <Server size={10} aria-hidden="true" />
            {hostBadge}
          </span>
        )}
        {mapping.workspaceRoot && (
          <code className="rounded-xs bg-paper-2 px-1.5 py-0.5 font-mono text-2xs text-ink-2">
            {mapping.workspaceRoot}
          </code>
        )}
      </div>
      {showActions && (
        <BoundHostActionButtons hasHostList={hasHostList} hasActiveSessions={hasActiveSessions} ctrl={ctrl} />
      )}
    </div>
  );
}

function UnregisterConfirmCard({ title, ctrl }: { readonly title: string; readonly ctrl: Controller }) {
  return (
    <div className="flex flex-col gap-2 rounded-md border border-rule bg-paper-2 p-2 text-xs text-ink-2">
      <p className="m-0">
        Remove &ldquo;{title}&rdquo; from T3 and unlink it from this project? The folder and its files stay on the host.
      </p>
      <label className="inline-flex items-center gap-1.5">
        <input
          type="checkbox"
          checked={ctrl.force}
          disabled={ctrl.isBusy}
          onChange={(e) => {
            ctrl.setForce(e.target.checked);
          }}
        />
        <span>Also remove it if it still has T3 threads (T3 may drop their history)</span>
      </label>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => {
            void ctrl.unregister();
          }}
          disabled={ctrl.isBusy}
          className="rounded-md bg-danger px-2.5 py-1 text-2xs font-semibold text-paper disabled:opacity-50"
        >
          {ctrl.isBusy ? "Unregistering…" : "Unregister"}
        </button>
        <button
          type="button"
          onClick={() => {
            ctrl.setConfirmingUnregister(false);
            ctrl.setForce(false);
          }}
          disabled={ctrl.isBusy}
          className="rounded-md border border-rule px-2.5 py-1 text-2xs text-ink-2 hover:bg-paper-3"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function ReattachTargetHostSelect({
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
      <label htmlFor={hostSelectId} className="text-2xs font-semibold text-ink-2">
        Target T3 host
      </label>
      <select
        id={hostSelectId}
        value={ctrl.effectiveHostId}
        onChange={(e) => {
          ctrl.selectHost(e.target.value);
        }}
        disabled={ctrl.isBusy}
        className="rounded-md border border-rule bg-paper px-2.5 py-1.5 text-xs text-ink focus-visible:outline-focus"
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

function ReattachFolderInputRow({
  inputId,
  placeholder,
  ctrl,
}: {
  readonly inputId: string;
  readonly placeholder: string;
  readonly ctrl: Controller;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={inputId} className="text-2xs font-semibold text-ink-2">
        Folder on target host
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
          className="min-w-0 flex-1 rounded-md border border-rule bg-paper px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-ink-3 focus-visible:outline-focus"
        />
        <button
          type="submit"
          disabled={ctrl.isBusy || ctrl.displayedPath === ""}
          className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper disabled:cursor-not-allowed disabled:opacity-50"
        >
          {ctrl.isBusy ? "Reattaching…" : "Reattach"}
        </button>
        <button
          type="button"
          onClick={() => {
            ctrl.setIsReattaching(false);
            ctrl.setError(null);
          }}
          disabled={ctrl.isBusy}
          className="rounded-md border border-rule bg-paper px-2.5 py-1.5 text-xs text-ink-2 hover:bg-paper-3"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function ReattachHostForm({
  project,
  hosts,
  ctrl,
}: {
  readonly project: Project;
  readonly hosts: readonly T3HostConnectionStatus[] | undefined;
  readonly ctrl: Controller;
}) {
  const root = ctrl.selectedHost?.projectsRoot ?? HOST_PROJECTS_ROOT_USER;
  const placeholder = suggestHostFolderPath(root, project.name) || "e.g. ~/www/my-project";

  return (
    <form
      className="flex flex-col gap-2 rounded-md border border-rule bg-paper-2 p-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        void ctrl.register();
      }}
    >
      {hosts && hosts.length > 0 && (
        <ReattachTargetHostSelect hostSelectId={`project-host-select-${project.id}`} hosts={hosts} ctrl={ctrl} />
      )}
      <ReattachFolderInputRow
        inputId={`project-host-folder-${project.id}`}
        placeholder={placeholder}
        ctrl={ctrl}
      />
      <p className="m-0 text-2xs text-ink-3">
        The repository must already be cloned at this folder on the target host (Git cloning UI is deferred).
      </p>
    </form>
  );
}

interface BoundHostFolderViewProps {
  readonly project: Project;
  readonly mapping: T3ProjectMapping;
  readonly hosts: readonly T3HostConnectionStatus[] | undefined;
  readonly activeSessionsCount: number;
  readonly ctrl: Controller;
}

export function BoundHostFolderView(props: BoundHostFolderViewProps) {
  const { project, mapping, hosts, activeSessionsCount, ctrl } = props;
  const hasHostList = Boolean(hosts && hosts.length > 0);
  const hasActiveSessions = activeSessionsCount > 0;

  return (
    <div className="flex flex-col gap-2">
      <BoundHostHeader
        mapping={mapping}
        boundHost={ctrl.boundHost}
        hasHostList={hasHostList}
        hasActiveSessions={hasActiveSessions}
        ctrl={ctrl}
      />
      {hasActiveSessions && (
        <p
          data-testid="project-host-busy-notice"
          className="m-0 rounded-md border border-rule bg-paper-2 px-2.5 py-1.5 text-2xs text-ink-2"
        >
          Cannot detach or change host while {String(activeSessionsCount)} T3{" "}
          {activeSessionsCount === 1 ? "session is" : "sessions are"} running on this project.
        </p>
      )}
      {ctrl.confirmingUnregister && <UnregisterConfirmCard title={mapping.t3ProjectTitle} ctrl={ctrl} />}
      {ctrl.isReattaching && <ReattachHostForm project={project} hosts={hosts} ctrl={ctrl} />}
    </div>
  );
}
