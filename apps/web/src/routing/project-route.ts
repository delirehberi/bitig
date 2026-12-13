/** Sections on the full-page project detail route (`/projects/:ref?tab=`). */
export type ProjectDetailTab = "details" | "memory" | "feedback";

const TAB_PARAM = "tab";
const PROJECT_DETAIL_PATTERN = /^\/projects\/([^/]+)$/;
const PROJECT_DETAIL_TABS = new Set<string>(["details", "memory", "feedback"]);

export function parseProjectTab(params: URLSearchParams): ProjectDetailTab | undefined {
  const raw = params.get(TAB_PARAM)?.trim();
  if (!raw || raw === "details" || !PROJECT_DETAIL_TABS.has(raw)) return undefined;
  return raw as ProjectDetailTab;
}

export function matchProjectDetailRef(trimmed: string, decodeSegment: (segment: string) => string): string | null {
  const match = PROJECT_DETAIL_PATTERN.exec(trimmed);
  if (!match) return null;
  const ref = decodeSegment(match[1] ?? "");
  return ref || null;
}

export function appendProjectTabParam(params: URLSearchParams, tab: ProjectDetailTab | undefined): void {
  if (tab && tab !== "details") params.set(TAB_PARAM, tab);
}
