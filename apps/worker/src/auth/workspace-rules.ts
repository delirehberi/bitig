import type { OrganisationRole } from "@bitig/core";

/** Account, organisation and admin paths apply their own checks instead of the workspace role. */
export function isUserOrAdminPath(path: string): boolean {
  return (
    path === "/api/me" ||
    path.startsWith("/api/me/") ||
    path === "/api/orgs" ||
    path.startsWith("/api/orgs/") ||
    path === "/api/invitations/accept" ||
    path.startsWith("/api/admin/") ||
    path === "/api/admin"
  );
}

export function requiredWorkspaceRole(method: string, path: string): OrganisationRole {
  if (path === "/api/backup/restore") return "owner";
  if (path === "/api/backup" || /^\/api\/projects\/[^/]+\/export$/.test(path)) return "editor";
  // Marking your own notifications read changes nothing in the workspace, so viewers may.
  if (path.startsWith("/api/notifications/")) return "viewer";
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return "viewer";
  return "editor";
}
