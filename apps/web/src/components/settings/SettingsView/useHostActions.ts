import { useState } from "react";
import type { T3HostConnectionStatus } from "@bitig/core";
import { trackEvent } from "../../../services/analytics";
import { disconnectT3, disconnectT3Host, updateT3Host } from "../../../services/t3";
import type { HostUpdateInput } from "./types";
import { useHostConnect } from "./useHostConnect";
import type { RemoteProjectsState } from "./useRemoteProjects";
import type { StatusMessagesState } from "./useStatusMessages";
import type { T3SettingsData } from "./useT3SettingsData";
import { errorMessage, hostDisplayName } from "./utils";

export function useHostActions(options: {
  readonly status: StatusMessagesState;
  readonly setHosts: T3SettingsData["setHosts"];
  readonly setRemoteProjectsByHost: RemoteProjectsState["setRemoteProjectsByHost"];
}) {
  const { status, setHosts, setRemoteProjectsByHost } = options;
  const { setError, setBanner } = status;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { connect, reauthorise } = useHostConnect(status, setIsSubmitting);

  async function submit(action: () => Promise<void>, fallbackMessage: string) {
    setIsSubmitting(true);
    setError(null);
    setBanner(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err, fallbackMessage));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function disconnect(host: T3HostConnectionStatus) {
    await submit(async () => {
      if (host.id === "default") {
        await disconnectT3();
      } else {
        await disconnectT3Host(host.id);
      }
      setHosts((prev) => prev.filter((item) => item.id !== host.id));
      setRemoteProjectsByHost((prev) =>
        Object.fromEntries(Object.entries(prev).filter(([key]) => key !== host.id)),
      );
      trackEvent("host_disconnected", { host_kind: host.kind });
      setBanner(`Disconnected ${hostDisplayName(host)}.`);
    }, "Could not disconnect T3 host.");
  }

  async function update(hostId: string, input: HostUpdateInput) {
    await submit(async () => {
      const updated = await updateT3Host(hostId, input);
      setHosts((prev) => prev.map((item) => (item.id === hostId ? updated : item)));
      setBanner(`Updated host ${hostDisplayName(updated)}.`);
    }, "Could not update T3 host.");
  }

  return { isSubmitting, connect, reauthorise, disconnect, update };
}

export type HostActions = ReturnType<typeof useHostActions>;
