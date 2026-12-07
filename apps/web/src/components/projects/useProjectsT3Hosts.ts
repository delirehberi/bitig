import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type {
  CreateProjectInput,
  Project,
  T3HostConnectionStatus,
  T3ProjectMapping,
  UpdateProjectInput,
} from "@bitig/core";
import { trackEvent } from "../../services/analytics";
import * as t3Service from "../../services/t3";
import { T3ApiError, fetchT3Connection, registerT3HostFolder } from "../../services/t3";
import type { ProjectModalSubmitExtras } from "./ProjectModal";

export interface HostFolderNotice {
  readonly tone: "success" | "error";
  readonly text: string;
}

function safeFetchHosts(signal: AbortSignal): Promise<T3HostConnectionStatus[]> {
  if ("fetchT3Hosts" in t3Service && typeof t3Service.fetchT3Hosts === "function") {
    return Promise.resolve(t3Service.fetchT3Hosts(signal)).catch(
      (): T3HostConnectionStatus[] => [],
    );
  }
  return Promise.resolve<T3HostConnectionStatus[]>([]);
}

function safeFetchMappings(signal: AbortSignal): Promise<T3ProjectMapping[]> {
  if (
    "fetchT3ProjectMappings" in t3Service &&
    typeof t3Service.fetchT3ProjectMappings === "function"
  ) {
    return Promise.resolve(t3Service.fetchT3ProjectMappings(signal)).catch(
      (): T3ProjectMapping[] => [],
    );
  }
  return Promise.resolve<T3ProjectMapping[]>([]);
}

interface InitialLoadSetters {
  readonly setHosts: Dispatch<SetStateAction<T3HostConnectionStatus[]>>;
  readonly setHostConnected: Dispatch<SetStateAction<boolean>>;
  readonly setMappings: Dispatch<SetStateAction<T3ProjectMapping[]>>;
}

function useInitialT3Metadata(projectCount: number, setters: InitialLoadSetters) {
  const { setHosts, setHostConnected, setMappings } = setters;
  useEffect(() => {
    if (projectCount === 0) return;
    const controller = new AbortController();
    void Promise.all([safeFetchHosts(controller.signal), safeFetchMappings(controller.signal)]).then(
      ([loadedHosts, loadedMappings]) => {
        if (controller.signal.aborted) return;
        if (Array.isArray(loadedHosts) && loadedHosts.length > 0) {
          setHosts(loadedHosts);
          setHostConnected(true);
        }
        if (Array.isArray(loadedMappings)) {
          setMappings(loadedMappings);
        }
      },
    );
    return () => {
      controller.abort();
    };
  }, [projectCount, setHosts, setHostConnected, setMappings]);
}

interface CreateCheckOptions {
  readonly hostFolderEnabled: boolean;
  readonly isCreating: boolean;
  readonly openKey: number;
  readonly setHosts: Dispatch<SetStateAction<T3HostConnectionStatus[]>>;
  readonly setHostConnected: Dispatch<SetStateAction<boolean>>;
  readonly setIsHostsLoading: Dispatch<SetStateAction<boolean>>;
}

function useCreateModalHostCheck(options: CreateCheckOptions) {
  const {
    hostFolderEnabled,
    isCreating,
    openKey,
    setHosts,
    setHostConnected,
    setIsHostsLoading,
  } = options;

  useEffect(() => {
    if (!hostFolderEnabled || !isCreating) return;
    const controller = new AbortController();
    void safeFetchHosts(controller.signal)
      .then(async (loadedHosts) => {
        if (controller.signal.aborted) return;
        const safeHosts = Array.isArray(loadedHosts) ? loadedHosts : [];
        if (safeHosts.length > 0) {
          setHosts(safeHosts);
          setHostConnected(true);
          return;
        }
        const status = await fetchT3Connection(controller.signal);
        setHosts([]);
        setHostConnected(status.connected);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        console.warn("could not check the T3 connection for the New Project dialog", err);
        setHostConnected(false);
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsHostsLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [hostFolderEnabled, isCreating, openKey, setHosts, setHostConnected, setIsHostsLoading]);
}

async function registerNewProjectFolder(
  created: Project,
  folder: string,
  hostId: string | undefined,
  handlers: {
    readonly setMappings: Dispatch<SetStateAction<T3ProjectMapping[]>>;
    readonly setHostFolderNotice: Dispatch<SetStateAction<HostFolderNotice | null>>;
  },
) {
  try {
    const result = hostId
      ? await registerT3HostFolder(created.id, folder, undefined, hostId)
      : await registerT3HostFolder(created.id, folder);
    handlers.setMappings((prev) => [
      ...prev.filter((m) => m.projectId !== created.id),
      result.mapping,
    ]);
    trackEvent("project_host_linked", { source: "project_create" });
    handlers.setHostFolderNotice({
      tone: "success",
      text: result.created
        ? `Registered ${folder} in T3 for "${created.name}".`
        : `${folder} was already registered in T3; linked it to "${created.name}".`,
    });
  } catch (err: unknown) {
    const reason = err instanceof T3ApiError ? err.message : "T3 could not be reached.";
    if (!(err instanceof T3ApiError)) {
      console.error("unexpected host folder registration failure", err);
    }
    handlers.setHostFolderNotice({
      tone: "error",
      text: `"${created.name}" was created, but its folder was not registered: ${reason} You can retry from the project's T3 panel.`,
    });
  }
}

function useProjectModalState(
  hostFolderEnabled: boolean,
  setIsHostsLoading: Dispatch<SetStateAction<boolean>>,
) {
  const [modalState, setModalState] = useState<{
    isOpen: boolean;
    project: Project | null;
    openKey: number;
  }>({ isOpen: false, project: null, openKey: 0 });
  const [isCreating, setIsCreating] = useState(false);

  function openProjectModal(project: Project | null) {
    if (project === null && hostFolderEnabled) setIsHostsLoading(true);
    setIsCreating(project === null);
    setModalState((prev) => ({ isOpen: true, project, openKey: prev.openKey + 1 }));
  }

  function closeProjectModal() {
    setIsCreating(false);
    setIsHostsLoading(false);
    setModalState((prev) => ({ ...prev, isOpen: false, project: null }));
  }

  return { modalState, isCreating, openProjectModal, closeProjectModal };
}

export interface UseProjectsModalAndHostsOptions {
  readonly projectCount: number;
  readonly hostFolderEnabled: boolean;
  readonly onCreateProject: (input: CreateProjectInput) => Promise<Project>;
  readonly onUpdateProject: (id: string, patch: UpdateProjectInput) => Promise<Project>;
}

export function useProjectsModalAndHosts(options: UseProjectsModalAndHostsOptions) {
  const [hostConnected, setHostConnected] = useState(false);
  const [hosts, setHosts] = useState<T3HostConnectionStatus[]>([]);
  const [mappings, setMappings] = useState<T3ProjectMapping[]>([]);
  const [isHostsLoading, setIsHostsLoading] = useState(false);
  const [hostFolderNotice, setHostFolderNotice] = useState<HostFolderNotice | null>(null);
  const modal = useProjectModalState(options.hostFolderEnabled, setIsHostsLoading);

  useInitialT3Metadata(options.projectCount, { setHosts, setHostConnected, setMappings });
  useCreateModalHostCheck({
    hostFolderEnabled: options.hostFolderEnabled,
    isCreating: modal.isCreating,
    openKey: modal.modalState.openKey,
    setHosts,
    setHostConnected,
    setIsHostsLoading,
  });

  async function handleModalSubmit(input: CreateProjectInput, extras?: ProjectModalSubmitExtras) {
    if (modal.modalState.project) {
      await options.onUpdateProject(modal.modalState.project.id, input);
      return;
    }
    const created = await options.onCreateProject(input);
    if (!extras?.hostFolderPath) return;
    await registerNewProjectFolder(created, extras.hostFolderPath, extras.hostId, {
      setMappings,
      setHostFolderNotice,
    });
  }

  return {
    ...modal,
    hostConnected,
    hosts,
    mappings,
    setMappings,
    isHostsLoading,
    hostFolderNotice,
    setHostFolderNotice,
    handleModalSubmit,
  };
}
