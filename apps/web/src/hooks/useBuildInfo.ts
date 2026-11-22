import { useEffect, useState } from "react";
import { BuildInfoError, fetchBuildInfo, type BuildInfo } from "../services/build-info";

export type BuildInfoState =
  | { kind: "loading" }
  | { kind: "ready"; info: BuildInfo }
  | { kind: "unavailable"; reason: string };

const UNKNOWN_FAILURE = "build check failed";

export function useBuildInfo(): BuildInfoState {
  const [state, setState] = useState<BuildInfoState>({ kind: "loading" });

  useEffect(() => {
    const controller = new AbortController();

    fetchBuildInfo(controller.signal).then(
      (info) => {
        setState({ kind: "ready", info });
      },
      (error: unknown) => {
        // Unmount cancelled the request; there is no UI left to update.
        if (controller.signal.aborted) return;
        const reason = error instanceof BuildInfoError ? error.message : UNKNOWN_FAILURE;
        if (!(error instanceof BuildInfoError)) {
          console.error("unexpected build info failure", error);
        }
        setState({ kind: "unavailable", reason });
      },
    );

    return () => {
      controller.abort();
    };
  }, []);

  return state;
}
