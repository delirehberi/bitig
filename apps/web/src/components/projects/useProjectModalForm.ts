import { useState, type SyntheticEvent } from "react";
import {
  DEFAULT_RUN_NOTIFICATION_LEVEL,
  findHostFolderPathIssue,
  hostFolderPathIssueMessage,
  suggestHostFolderPath,
  type CreateProjectInput,
  type HostFolderCheckResult,
  type Project,
  type ProjectKind,
  type ProjectResource,
  type RunNotificationLevel,
  type T3HostConnectionStatus,
} from "@bitig/core";
import { T3ApiError, checkT3HostFolder } from "../../services/t3";
import { toResources, type ResourceDraft } from "./resource-drafts";

export interface ProjectModalSubmitExtras {
  /** Existing folder on the connected T3 host to register for the new project (#BIT-148). */
  readonly hostFolderPath?: string;
  /** Selected T3 host ID when binding the new project to a specific host (#BIT-152). */
  readonly hostId?: string;
}

interface UseHostFolderDraftOptions {
  readonly hosts: readonly T3HostConnectionStatus[] | undefined;
  readonly name: string;
  readonly showHostFolder: boolean;
}

function resolveSelectedHost(
  hosts: readonly T3HostConnectionStatus[] | undefined,
  selectedHostId: string,
): { effectiveHostId: string; selectedHost: T3HostConnectionStatus | undefined } {
  if (!hosts || hosts.length === 0) {
    return { effectiveHostId: selectedHostId, selectedHost: undefined };
  }
  const effectiveHostId = selectedHostId === "" ? (hosts[0]?.id ?? "") : selectedHostId;
  const selectedHost = hosts.find((h) => h.id === effectiveHostId) ?? hosts[0];
  return { effectiveHostId, selectedHost };
}

function resolveApiHostId(selectedHost: T3HostConnectionStatus | undefined): string | undefined {
  return selectedHost && selectedHost.id !== "default" ? selectedHost.id : undefined;
}

function useFolderCheckState(
  displayedFolderPath: string,
  selectedHost: T3HostConnectionStatus | undefined,
) {
  const [isCheckingFolder, setIsCheckingFolder] = useState(false);
  const [folderCheck, setFolderCheck] = useState<HostFolderCheckResult | null>(null);
  const [folderCheckError, setFolderCheckError] = useState<string | null>(null);

  function clearFolderFeedback() {
    setFolderCheck(null);
    setFolderCheckError(null);
  }

  async function checkFolder() {
    const folder = displayedFolderPath.trim();
    if (!folder) return;
    const issue = findHostFolderPathIssue(folder);
    if (issue) {
      setFolderCheckError(hostFolderPathIssueMessage(issue));
      setFolderCheck(null);
      return;
    }
    setIsCheckingFolder(true);
    clearFolderFeedback();
    try {
      setFolderCheck(await checkT3HostFolder(folder, undefined, resolveApiHostId(selectedHost)));
    } catch (err: unknown) {
      setFolderCheckError(
        err instanceof T3ApiError ? err.message : "Could not check the folder on the T3 host.",
      );
    } finally {
      setIsCheckingFolder(false);
    }
  }

  return { isCheckingFolder, folderCheck, folderCheckError, clearFolderFeedback, checkFolder };
}

export function useHostFolderDraft({ hosts, name, showHostFolder }: UseHostFolderDraftOptions) {
  const [selectedHostId, setSelectedHostId] = useState<string>(() => hosts?.[0]?.id ?? "");
  const [hostFolderPath, setHostFolderPath] = useState("");
  const [folderEdited, setFolderEdited] = useState(false);

  const { effectiveHostId, selectedHost } = resolveSelectedHost(hosts, selectedHostId);
  const displayedFolderPath =
    showHostFolder && selectedHost && !folderEdited
      ? suggestHostFolderPath(selectedHost.projectsRoot, name)
      : hostFolderPath;
  const check = useFolderCheckState(displayedFolderPath, selectedHost);

  function selectHost(nextId: string) {
    setSelectedHostId(nextId);
    check.clearFolderFeedback();
  }

  function changeFolderPath(nextPath: string) {
    setFolderEdited(true);
    setHostFolderPath(nextPath);
    check.clearFolderFeedback();
  }

  return {
    effectiveHostId,
    selectedHost,
    displayedFolderPath,
    ...check,
    selectHost,
    changeFolderPath,
  };
}

function resolveInitialDraftText(project: Project | null | undefined): {
  readonly name: string;
  readonly description: string;
  readonly kind: ProjectKind;
  readonly level: RunNotificationLevel;
  readonly key: string;
  readonly resources: ResourceDraft[];
} {
  if (!project) {
    return {
      name: "",
      description: "",
      kind: "hobby",
      level: DEFAULT_RUN_NOTIFICATION_LEVEL,
      key: "",
      resources: [] as ResourceDraft[],
    };
  }
  return {
    name: project.name,
    description: project.description,
    kind: project.kind,
    level: project.runNotificationLevel ?? DEFAULT_RUN_NOTIFICATION_LEVEL,
    key: project.key ?? "",
    resources: project.resources?.map((resource) => ({ ...resource })) ?? [],
  };
}

export function useProjectDraftFields(project: Project | null | undefined) {
  const initial = resolveInitialDraftText(project);
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [kind, setKind] = useState<ProjectKind>(initial.kind);
  const [runNotificationLevel, setRunNotificationLevel] = useState<RunNotificationLevel>(
    initial.level,
  );
  // Empty means "derive from the name" for a new project and "keep" for one without a key yet.
  const [key, setKey] = useState(initial.key);
  const [resources, setResources] = useState<ResourceDraft[]>(initial.resources);

  return {
    name,
    setName,
    description,
    setDescription,
    kind,
    setKind,
    runNotificationLevel,
    setRunNotificationLevel,
    key,
    setKey,
    resources,
    setResources,
  };
}

function shouldIncludeNotificationLevel(
  isEditing: boolean,
  project: Project | null | undefined,
  runNotificationLevel: RunNotificationLevel,
): boolean {
  const initialLevel = project?.runNotificationLevel ?? DEFAULT_RUN_NOTIFICATION_LEVEL;
  if (runNotificationLevel !== initialLevel) return true;
  if (isEditing) return project?.runNotificationLevel !== undefined;
  return runNotificationLevel !== DEFAULT_RUN_NOTIFICATION_LEVEL;
}

interface BuildSubmissionArgs {
  readonly project: Project | null | undefined;
  readonly isEditing: boolean;
  readonly name: string;
  readonly description: string;
  readonly kind: ProjectKind;
  readonly runNotificationLevel: RunNotificationLevel;
  readonly key: string;
  readonly resources: ResourceDraft[];
  readonly showHostFolder: boolean;
  readonly displayedFolderPath: string;
  readonly selectedHost: T3HostConnectionStatus | undefined;
}

type PreparedSubmission =
  | { readonly ok: false; readonly error: string }
  | {
      readonly ok: true;
      readonly input: CreateProjectInput;
      readonly extras: ProjectModalSubmitExtras | undefined;
    };

function buildCreateProjectInput(
  args: BuildSubmissionArgs,
  parsedResources: ProjectResource[],
): CreateProjectInput {
  const includeLevel = shouldIncludeNotificationLevel(
    args.isEditing,
    args.project,
    args.runNotificationLevel,
  );
  const trimmedKey = args.key.trim();
  const includeKey = trimmedKey !== "" && trimmedKey.toUpperCase() !== args.project?.key;
  const includeResources = parsedResources.length > 0 || args.isEditing;
  return {
    name: args.name.trim(),
    description: args.description.trim(),
    kind: args.kind,
    ...(includeLevel ? { runNotificationLevel: args.runNotificationLevel } : {}),
    ...(includeKey ? { key: trimmedKey } : {}),
    ...(includeResources ? { resources: parsedResources } : {}),
  };
}

function prepareSubmission(args: BuildSubmissionArgs): PreparedSubmission {
  if (!args.name.trim()) {
    return { ok: false, error: "Project name is required" };
  }
  const links = toResources(args.resources);
  if (!links.ok) {
    return { ok: false, error: links.error };
  }
  const folder = args.showHostFolder ? args.displayedFolderPath : "";
  if (folder !== "") {
    const issue = findHostFolderPathIssue(folder);
    if (issue) {
      return { ok: false, error: hostFolderPathIssueMessage(issue) };
    }
  }
  const hostId = resolveApiHostId(args.selectedHost);
  const extras =
    folder !== "" ? { hostFolderPath: folder, ...(hostId ? { hostId } : {}) } : undefined;
  return { ok: true, input: buildCreateProjectInput(args, links.resources), extras };
}

interface SubmitHandlerOptions extends BuildSubmissionArgs {
  readonly onSubmit: (
    input: CreateProjectInput,
    extras?: ProjectModalSubmitExtras,
  ) => Promise<void>;
  readonly onClose: () => void;
}

export function useProjectModalSubmit(options: SubmitHandlerOptions) {
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const prepared = prepareSubmission(options);
    if (!prepared.ok) {
      setError(prepared.error);
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await (prepared.extras
        ? options.onSubmit(prepared.input, prepared.extras)
        : options.onSubmit(prepared.input));
      options.onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to save project");
    } finally {
      setIsSubmitting(false);
    }
  }

  return { error, isSubmitting, handleSubmit };
}
