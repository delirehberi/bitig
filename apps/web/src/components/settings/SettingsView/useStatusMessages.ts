import { useEffect, useState } from "react";
import { consumeT3CallbackParams, initialCallbackBanner, initialCallbackError } from "./oauth-callback";

/** The panel's error and success messages, seeded from an OAuth callback URL. */
export function useStatusMessages() {
  const [error, setError] = useState<string | null>(initialCallbackError);
  const [banner, setBanner] = useState<string | null>(initialCallbackBanner);

  useEffect(() => {
    consumeT3CallbackParams();
  }, []);

  return { error, setError, banner, setBanner };
}

export type StatusMessagesState = ReturnType<typeof useStatusMessages>;
