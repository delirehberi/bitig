import { useState, type SyntheticEvent } from "react";
import { defaultT3HostProjectsRoot, type T3HostConnectionStatus } from "@bitig/core";
import type { HostActions } from "./useHostActions";
import { useProjectsRootDraft } from "./useProjectsRootDraft";

export function useHostEditor(host: T3HostConnectionStatus, onUpdateHost: HostActions["update"]) {
  const [isEditing, setIsEditing] = useState(false);
  const [label, setLabel] = useState(host.label ?? "");
  const draft = useProjectsRootDraft(host.kind, host.projectsRoot);

  function open() {
    setLabel(host.label ?? "");
    draft.reset(host.kind, host.projectsRoot);
    setIsEditing(true);
  }

  async function save(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedRoot = draft.projectsRoot.trim() || defaultT3HostProjectsRoot(draft.kind);
    const trimmedLabel = label.trim();
    await onUpdateHost(host.id, {
      label: trimmedLabel.length > 0 ? trimmedLabel : null,
      kind: draft.kind,
      projectsRoot: trimmedRoot,
    });
    setIsEditing(false);
  }

  function cancel() {
    setIsEditing(false);
  }

  return { isEditing, label, setLabel, draft, open, save, cancel };
}

export type HostEditor = ReturnType<typeof useHostEditor>;
