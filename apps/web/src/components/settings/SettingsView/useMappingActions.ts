import { useState } from "react";
import { trackEvent } from "../../../services/analytics";
import {
  deleteT3IdeasWorkspace,
  deleteT3ProjectMapping,
  saveT3IdeasWorkspace,
  saveT3ProjectMapping,
} from "../../../services/t3";
import type { SetMessage } from "./types";
import type { RemoteProjectsState } from "./useRemoteProjects";
import type { T3SettingsData } from "./useT3SettingsData";
import { decodeSelection, errorMessage, findRemoteProject, remoteProjectTitle } from "./utils";

/** `savingProjectId` value while the ideas workspace is being saved, so its select disables itself. */
export const IDEAS_WORKSPACE_SAVING_KEY = "ideas-workspace";

/** Tracks which select is saving, and reports why a save failed. */
function useSaving(setError: SetMessage) {
  const [savingProjectId, setSavingProjectId] = useState<string | null>(null);

  async function save(savingKey: string, action: () => Promise<void>, fallbackMessage: string) {
    setSavingProjectId(savingKey);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err, fallbackMessage));
    } finally {
      setSavingProjectId(null);
    }
  }

  return { savingProjectId, save };
}

export function useMappingActions(options: {
  readonly data: T3SettingsData;
  readonly remoteProjectsByHost: RemoteProjectsState["remoteProjectsByHost"];
  readonly setError: SetMessage;
}) {
  const { data, remoteProjectsByHost, setError } = options;
  const { hosts, setMappings, setIdeasWorkspace } = data;
  const { savingProjectId, save } = useSaving(setError);

  async function saveMapping(projectId: string, encodedSelection: string) {
    const { hostId, t3ProjectId } = decodeSelection(encodedSelection, hosts[0]?.id);
    const remote = findRemoteProject(remoteProjectsByHost, hostId, t3ProjectId);
    const saved = await saveT3ProjectMapping(projectId, {
      t3ProjectId,
      t3ProjectTitle: remoteProjectTitle(remote, t3ProjectId),
      ...(hostId && hostId !== "default" ? { hostId } : {}),
      ...(remote?.workspaceRoot ? { workspaceRoot: remote.workspaceRoot } : {}),
    });
    setMappings((prev) => [...prev.filter((m) => m.projectId !== projectId), saved]);
    trackEvent("project_host_linked", { source: "settings" });
  }

  async function removeMapping(projectId: string) {
    await deleteT3ProjectMapping(projectId);
    setMappings((prev) => prev.filter((m) => m.projectId !== projectId));
  }

  async function saveIdeasWorkspace(encodedSelection: string) {
    if (!encodedSelection) {
      await deleteT3IdeasWorkspace();
      setIdeasWorkspace(null);
      return;
    }
    const { hostId = "", t3ProjectId } = decodeSelection(encodedSelection, undefined);
    const remote = findRemoteProject(remoteProjectsByHost, hostId, t3ProjectId);
    const t3ProjectTitle = remoteProjectTitle(remote, t3ProjectId);
    setIdeasWorkspace(await saveT3IdeasWorkspace({ hostId, t3ProjectId, t3ProjectTitle }));
  }

  function changeMapping(projectId: string, encodedSelection: string) {
    const action = () =>
      encodedSelection ? saveMapping(projectId, encodedSelection) : removeMapping(projectId);
    return save(projectId, action, "Could not update project mapping.");
  }

  function changeIdeasWorkspace(encodedSelection: string) {
    const action = () => saveIdeasWorkspace(encodedSelection);
    return save(IDEAS_WORKSPACE_SAVING_KEY, action, "Could not update the ideas workspace.");
  }

  return { savingProjectId, changeMapping, changeIdeasWorkspace };
}
