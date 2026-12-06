import { useState } from "react";
import { defaultT3HostProjectsRoot, type T3HostKind } from "@bitig/core";

/** A host kind and its projects root: the root follows the kind until the person types one. */
export function useProjectsRootDraft(initialKind: T3HostKind, initialRoot: string) {
  const [kind, setKind] = useState<T3HostKind>(initialKind);
  const [projectsRoot, setProjectsRoot] = useState(initialRoot);
  const [dirty, setDirty] = useState(false);

  return {
    kind,
    projectsRoot,
    changeKind(nextKind: T3HostKind) {
      setKind(nextKind);
      if (!dirty) {
        setProjectsRoot(defaultT3HostProjectsRoot(nextKind));
      }
    },
    changeProjectsRoot(value: string) {
      setProjectsRoot(value);
      setDirty(true);
    },
    reset(nextKind: T3HostKind, nextRoot: string) {
      setKind(nextKind);
      setProjectsRoot(nextRoot);
      setDirty(false);
    },
  };
}
