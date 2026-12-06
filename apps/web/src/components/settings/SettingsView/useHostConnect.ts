import type { T3HostConnectionStatus } from "@bitig/core";
import { trackEvent } from "../../../services/analytics";
import { startT3OAuth } from "../../../services/t3";
import type { ConnectHostInput } from "./types";
import type { StatusMessagesState } from "./useStatusMessages";
import { connectRequest, errorMessage, reauthoriseRequest } from "./utils";

type StartOAuthInput = Parameters<typeof startT3OAuth>[0];

/** Starting OAuth, either for a new host or to reauthorise an existing one. */
export function useHostConnect(
  { setError, setBanner }: StatusMessagesState,
  setIsSubmitting: (isSubmitting: boolean) => void,
) {
  async function redirectToOAuth(input: StartOAuthInput, fallbackMessage: string) {
    try {
      const { authorizationUrl } = await startT3OAuth(input);
      window.location.assign(authorizationUrl);
    } catch (err) {
      trackEvent("host_connect_failed", { stage: "start" });
      setError(errorMessage(err, fallbackMessage));
      setIsSubmitting(false);
    }
  }

  async function connect(input: ConnectHostInput) {
    const typedUrl = input.mcpUrl.trim();
    if (!typedUrl) {
      setError("Enter your T3 Code /mcp URL first.");
      return;
    }
    setIsSubmitting(true);
    setError(null);
    setBanner(null);
    trackEvent("host_connect_started", { host_kind: input.kind, action: "connect" });
    await redirectToOAuth(connectRequest(input, typedUrl), "Could not start T3 OAuth.");
  }

  async function reauthorise(host: T3HostConnectionStatus) {
    setIsSubmitting(true);
    setError(null);
    setBanner(null);
    trackEvent("host_connect_started", { host_kind: host.kind, action: "reauthorise" });
    await redirectToOAuth(reauthoriseRequest(host), "Could not reauthorise T3 host.");
  }

  return { connect, reauthorise };
}
