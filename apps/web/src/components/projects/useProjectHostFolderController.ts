import { useEffect, useRef, useState } from "react";
import {
  HOST_PROJECTS_ROOT_CONTAINER,
  HOST_PROJECTS_ROOT_USER,
  findHostFolderPathIssue,
  hostFolderPathIssueMessage,
  suggestHostFolderPath,
  type Project,
  type T3HostConnectionStatus,
  type T3ProjectMapping,
} from "@bitig/core";
import { trackEvent } from "../../services/analytics";
import { T3ApiError, registerT3HostFolder, unregisterT3HostFolder } from "../../services/t3";

export const HOST_FOLDER_ROOTS = [HOST_PROJECTS_ROOT_USER, HOST_PROJECTS_ROOT_CONTAINER] as const;

function describeFailure(err: unknown, fallback: string): string {
  if (err instanceof T3ApiError) return err.message;
  console.error(fallback, err);
  return fallback;
}

export function formatHostName(host: Pick<T3HostConnectionStatus, "id" | "label" | "mcpUrl">): string {
  const trimmed = host.label?.trim();
  if (trimmed) return trimmed;
  return host.mcpUrl || host.id;
}

function resolveSelectedHost(
  hosts: readonly T3HostConnectionStatus[] | undefined,
  selectedHostId: string,
): { readonly effectiveHostId: string; readonly selectedHost: T3HostConnectionStatus | undefined } {
  if (!hosts || hosts.length === 0) return { effectiveHostId: selectedHostId, selectedHost: undefined };
  const effectiveHostId = selectedHostId === "" ? (hosts[0]?.id ?? "") : selectedHostId;
  const selectedHost = hosts.find((h) => h.id === effectiveHostId) ?? hosts[0];
  return { effectiveHostId, selectedHost };
}

function resolveBoundHost(
  mapping: T3ProjectMapping | undefined,
  hosts: readonly T3HostConnectionStatus[] | undefined,
): T3HostConnectionStatus | undefined {
  if (!mapping || !hosts) return undefined;
  if (mapping.hostId) return hosts.find((h) => h.id === mapping.hostId);
  return hosts.length === 1 ? hosts[0] : undefined;
}

function resolveDisplayedPath(
  selectedHost: T3HostConnectionStatus | undefined,
  pathEdited: boolean,
  path: string,
  projectName: string,
): string {
  if (selectedHost && !pathEdited) {
    return suggestHostFolderPath(selectedHost.projectsRoot, projectName);
  }
  return path;
}

function useAbortSignalStarter() {
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
    };
  }, []);

  return (): AbortSignal => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    return controller.signal;
  };
}

function callRegisterHostFolder(
  projectId: string,
  targetPath: string,
  signal: AbortSignal,
  selectedHost: T3HostConnectionStatus | undefined,
) {
  const hostIdToPass = selectedHost && selectedHost.id !== "default" ? selectedHost.id : undefined;
  if (hostIdToPass) return registerT3HostFolder(projectId, targetPath, signal, hostIdToPass);
  return registerT3HostFolder(projectId, targetPath, signal);
}

function useHostFolderUiState(hosts: readonly T3HostConnectionStatus[] | undefined) {
  const [selectedHostId, setSelectedHostId] = useState<string>(() => hosts?.[0]?.id ?? "");
  const [path, setPath] = useState("");
  const [pathEdited, setPathEdited] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmingUnregister, setConfirmingUnregister] = useState(false);
  const [isReattaching, setIsReattaching] = useState(false);
  const [force, setForce] = useState(false);

  function resetPathDraft() {
    setPath("");
    setPathEdited(false);
  }

  function clearFeedback() {
    setError(null);
    setNotice(null);
  }

  return {
    selectedHostId,
    setSelectedHostId,
    path,
    setPath,
    pathEdited,
    setPathEdited,
    isBusy,
    setIsBusy,
    error,
    setError,
    notice,
    setNotice,
    confirmingUnregister,
    setConfirmingUnregister,
    isReattaching,
    setIsReattaching,
    force,
    setForce,
    resetPathDraft,
    clearFeedback,
  };
}

interface HostFolderControllerInput {
  readonly project: Project;
  readonly mapping: T3ProjectMapping | undefined;
  readonly hosts: readonly T3HostConnectionStatus[] | undefined;
  readonly onMappingChange: (mapping: T3ProjectMapping | undefined) => void;
}

async function performRegister(options: {
  readonly projectId: string;
  readonly displayedPath: string;
  readonly selectedHost: T3HostConnectionStatus | undefined;
  readonly beginRequest: () => AbortSignal;
  readonly ui: ReturnType<typeof useHostFolderUiState>;
  readonly onMappingChange: (mapping: T3ProjectMapping | undefined) => void;
}) {
  const { projectId, displayedPath, selectedHost, beginRequest, ui, onMappingChange } = options;
  const issue = findHostFolderPathIssue(displayedPath);
  if (issue) {
    ui.setError(hostFolderPathIssueMessage(issue));
    return;
  }
  const signal = beginRequest();
  ui.setIsBusy(true);
  ui.clearFeedback();
  try {
    const result = await callRegisterHostFolder(projectId, displayedPath, signal, selectedHost);
    if (signal.aborted) return;
    ui.resetPathDraft();
    ui.setIsReattaching(false);
    ui.setNotice(
      result.created
        ? `Registered ${displayedPath} in T3.`
        : `${displayedPath} was already registered in T3; linked it.`,
    );
    trackEvent("project_host_linked", { source: "project_modal" });
    onMappingChange(result.mapping);
  } catch (err: unknown) {
    if (!signal.aborted) ui.setError(describeFailure(err, "Could not register the folder in T3."));
  } finally {
    if (!signal.aborted) ui.setIsBusy(false);
  }
}

async function performUnregister(options: {
  readonly projectId: string;
  readonly beginRequest: () => AbortSignal;
  readonly ui: ReturnType<typeof useHostFolderUiState>;
  readonly onMappingChange: (mapping: T3ProjectMapping | undefined) => void;
}) {
  const { projectId, beginRequest, ui, onMappingChange } = options;
  const signal = beginRequest();
  ui.setIsBusy(true);
  ui.clearFeedback();
  try {
    await unregisterT3HostFolder(projectId, { force: ui.force, signal });
    if (signal.aborted) return;
    ui.setConfirmingUnregister(false);
    ui.setForce(false);
    ui.setNotice("Unregistered from T3. The folder is still on the host.");
    onMappingChange(undefined);
  } catch (err: unknown) {
    if (!signal.aborted) ui.setError(describeFailure(err, "Could not unregister the folder in T3."));
  } finally {
    if (!signal.aborted) ui.setIsBusy(false);
  }
}

export function useProjectHostFolderController(input: HostFolderControllerInput) {
  const { project, mapping, hosts, onMappingChange } = input;
  const ui = useHostFolderUiState(hosts);
  const beginRequest = useAbortSignalStarter();
  const { effectiveHostId, selectedHost } = resolveSelectedHost(hosts, ui.selectedHostId);
  const displayedPath = resolveDisplayedPath(selectedHost, ui.pathEdited, ui.path, project.name);
  const boundHost = resolveBoundHost(mapping, hosts);

  function startReattach() {
    const currentId = boundHost?.id ?? mapping?.hostId;
    const otherHost = hosts?.find((h) => h.id !== currentId) ?? hosts?.[0];
    if (otherHost) ui.setSelectedHostId(otherHost.id);
    ui.resetPathDraft();
    ui.setConfirmingUnregister(false);
    ui.clearFeedback();
    ui.setIsReattaching(true);
  }

  return {
    effectiveHostId,
    selectedHost,
    displayedPath,
    boundHost,
    isBusy: ui.isBusy,
    error: ui.error,
    notice: ui.notice,
    confirmingUnregister: ui.confirmingUnregister,
    isReattaching: ui.isReattaching,
    force: ui.force,
    setForce: ui.setForce,
    setConfirmingUnregister: ui.setConfirmingUnregister,
    setIsReattaching: ui.setIsReattaching,
    setError: ui.setError,
    setNotice: ui.setNotice,
    selectHost: (hostId: string) => {
      ui.setSelectedHostId(hostId);
      ui.setError(null);
    },
    editPath: (nextPath: string) => {
      ui.setPathEdited(true);
      ui.setPath(nextPath);
    },
    register: () =>
      performRegister({ projectId: project.id, displayedPath, selectedHost, beginRequest, ui, onMappingChange }),
    unregister: () => performUnregister({ projectId: project.id, beginRequest, ui, onMappingChange }),
    startReattach,
  };
}
