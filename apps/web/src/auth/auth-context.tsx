import type { ReactNode } from "react";
import { AuthContext } from "./auth-types";
import { useAuthProviderValue } from "./useAuthProviderValue";

interface AuthProviderProps {
  /** Whether this deployment requires dashboard sign-in. */
  readonly enabled: boolean;
  readonly children: ReactNode;
}

export function AuthProvider({ enabled, children }: AuthProviderProps) {
  const value = useAuthProviderValue(enabled);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
