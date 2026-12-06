import { createContext, useContext } from "react";

/** A role a task can be assigned to, as the organisation sees it (#BIT-231). */
export interface RoleOption {
  readonly templateId: string;
  readonly name: string;
}

export const RoleOptionsContext = createContext<readonly RoleOption[]>([]);

export function useRoleOptions(): readonly RoleOption[] {
  return useContext(RoleOptionsContext);
}
