import { useState, type SyntheticEvent } from "react";
import { defaultT3HostProjectsRoot } from "@bitig/core";
import type { HostActions } from "./useHostActions";
import { useProjectsRootDraft } from "./useProjectsRootDraft";

export function useConnectHostForm(onConnect: HostActions["connect"]) {
  const [mcpUrl, setMcpUrl] = useState("");
  const [label, setLabel] = useState("");
  const draft = useProjectsRootDraft("user", defaultT3HostProjectsRoot("user"));

  function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    void onConnect({ mcpUrl, label, kind: draft.kind, projectsRoot: draft.projectsRoot });
  }

  return { mcpUrl, setMcpUrl, label, setLabel, draft, submit };
}

export type ConnectHostFormState = ReturnType<typeof useConnectHostForm>;
