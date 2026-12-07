import { useState } from "react";
import { SettingsTabContent } from "./SettingsView/SettingsTabContent";
import { SettingsTabList } from "./SettingsView/SettingsTabList";
import type { SettingsViewProps } from "./SettingsView/types";
import type { SettingsTab } from "./SettingsView/utils";

export function SettingsView({ mode, projects, role }: SettingsViewProps) {
  const [tab, setTab] = useState<SettingsTab>("t3");

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="m-0 font-display text-2xl font-bold text-ink">Settings</h1>
        <p className="m-0 text-sm text-ink-2">
          Manage MCP client access, your T3 Code integration, task hierarchy imports, and browser notifications.
        </p>
      </header>
      <SettingsTabList tab={tab} onSelect={setTab} />
      <div role="tabpanel" id={`settings-panel-${tab}`} aria-labelledby={`settings-tab-${tab}`} tabIndex={0}>
        <SettingsTabContent tab={tab} mode={mode} projects={projects} role={role} />
      </div>
    </div>
  );
}
