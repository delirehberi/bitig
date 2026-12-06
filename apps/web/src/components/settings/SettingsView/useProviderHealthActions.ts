import { useState } from "react";
import type { ProviderHealthEntry } from "@bitig/core";
import { clearT3ProviderHealth } from "../../../services/t3";
import type { StatusMessagesState } from "./useStatusMessages";
import type { T3SettingsData } from "./useT3SettingsData";
import { errorMessage, providerHealthEntryKey } from "./utils";

export function useProviderHealthActions(
  { setError, setBanner }: StatusMessagesState,
  setProviderHealth: T3SettingsData["setProviderHealth"],
) {
  const [clearingHealthKey, setClearingHealthKey] = useState<string | null>(null);

  async function clearProviderHealth(entry: ProviderHealthEntry) {
    const key = providerHealthEntryKey(entry);
    setClearingHealthKey(key);
    setError(null);
    setBanner(null);
    try {
      await clearT3ProviderHealth(entry.hostId, entry.providerInstanceId, entry.pool);
      setProviderHealth((prev) => prev.filter((item) => providerHealthEntryKey(item) !== key));
      setBanner(`Cleared ${entry.providerInstanceId} health status.`);
    } catch (err) {
      setError(errorMessage(err, "Could not clear provider health."));
    } finally {
      setClearingHealthKey(null);
    }
  }

  return { clearingHealthKey, clearProviderHealth };
}
