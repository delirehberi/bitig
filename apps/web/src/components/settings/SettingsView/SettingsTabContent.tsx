import { LegacyHierarchyPanel } from "../LegacyHierarchyPanel";
import { McpTokensPanel } from "../McpTokensPanel";
import { NotificationsPanel } from "../NotificationsPanel";
import { T3SettingsPanel } from "./T3SettingsPanel";
import type { SettingsViewProps } from "./types";
import type { SettingsTab } from "./utils";

function CloudflareOnlyNote({ children }: { readonly children: string }) {
  return (
    <p role="note" className="rounded-lg border border-rule bg-paper-2 p-5 text-sm text-ink-2">
      {children}
    </p>
  );
}

export function SettingsTabContent({ tab, mode, projects, role }: SettingsViewProps & { readonly tab: SettingsTab }) {
  if (tab === "t3") return <T3SettingsPanel mode={mode} projects={projects} role={role} />;
  if (tab === "notifications") return <NotificationsPanel mode={mode} />;
  if (tab === "hierarchy") {
    return mode === "cloudflare" ? (
      <LegacyHierarchyPanel projects={projects} role={role} />
    ) : (
      <CloudflareOnlyNote>
        Legacy task hierarchy inventory requires the Cloudflare Worker storage mode.
      </CloudflareOnlyNote>
    );
  }
  return mode === "cloudflare" ? (
    <McpTokensPanel />
  ) : (
    <CloudflareOnlyNote>MCP token management requires the Cloudflare Worker storage mode.</CloudflareOnlyNote>
  );
}
