import type { KeyboardEvent } from "react";
import { adjacentTab, SETTINGS_TABS, type SettingsTab } from "./utils";

const TAB_KEYS: readonly string[] = ["ArrowLeft", "ArrowRight", "Home", "End"];

export function SettingsTabList({
  tab,
  onSelect,
}: {
  readonly tab: SettingsTab;
  readonly onSelect: (tab: SettingsTab) => void;
}) {
  function handleKeyDown(event: KeyboardEvent) {
    if (!TAB_KEYS.includes(event.key)) return;
    event.preventDefault();
    const next = adjacentTab(tab, event.key);
    onSelect(next);
    document.getElementById(`settings-tab-${next}`)?.focus();
  }

  return (
    <div role="tablist" aria-label="Settings" className="flex gap-2 border-b border-rule pb-2">
      {SETTINGS_TABS.map((item) => (
        <button
          key={item.id}
          id={`settings-tab-${item.id}`}
          type="button"
          role="tab"
          aria-selected={tab === item.id}
          aria-controls={`settings-panel-${item.id}`}
          tabIndex={tab === item.id ? 0 : -1}
          className={`rounded-md px-4 py-2 text-sm font-semibold ${tab === item.id ? "bg-accent-soft text-accent-ink" : "text-ink-2 hover:bg-paper-2"}`}
          onClick={() => {
            onSelect(item.id);
          }}
          onKeyDown={handleKeyDown}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
