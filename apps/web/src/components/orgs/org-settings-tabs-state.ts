export function currentOrgSettingsTab(href: string, isOwner: boolean, canManage: boolean): string {
  const requestedTab = new URL(href, window.location.origin).searchParams.get("tab") ?? "general";
  if (requestedTab === "models" && isOwner) return requestedTab;
  if (requestedTab === "roles") return requestedTab;
  if (requestedTab === "data" && canManage) return requestedTab;
  return "general";
}
