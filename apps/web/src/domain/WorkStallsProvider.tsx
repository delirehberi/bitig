import { useMemo, type ReactNode } from "react";
import type { WorkStallsState } from "../hooks/useWorkStalls";
import { buildWorkStallsContextValue, WorkStallsContext } from "./work-stalls-context";

export function WorkStallsProvider({
  value,
  children,
}: {
  readonly value: WorkStallsState;
  readonly children: ReactNode;
}) {
  const contextValue = useMemo(() => buildWorkStallsContextValue(value), [value]);
  return <WorkStallsContext.Provider value={contextValue}>{children}</WorkStallsContext.Provider>;
}
