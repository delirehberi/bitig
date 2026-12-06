import type { Context } from "hono";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { formatErrorResult, formatSuccessResult } from "@bitig/mcp-tools";
import { D1OrgRoleStore } from "@bitig/storage-d1";
import type { AppEnv } from "./app-env";
import { listOrgRoles } from "./org-roles";

export function registerOrgRoleTools(server: McpServer, context: Context<AppEnv>): void {
  // Read-only view of the organisation's roles: effective settings and any pending update diff (#BIT-229).
  server.registerTool(
    "list_org_roles",
    {
      description:
        "List the organisation's agent roles: each global role template with this organisation's overrides applied, its autonomy and budget, and any pending template update with the field-level diff.",
      annotations: { readOnlyHint: true },
      inputSchema: {},
    },
    async () => {
      try {
        const orgId = context.get("orgId");
        if (!orgId) throw new Error("No organisation is selected for this token");
        return formatSuccessResult(
          await listOrgRoles(new D1OrgRoleStore(context.env.DB, orgId), orgId, Date.now()),
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );
}
