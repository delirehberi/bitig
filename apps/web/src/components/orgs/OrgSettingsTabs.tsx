import type { KeyboardEvent } from "react";
import { useEffect } from "react";
import { navigate, useLocationHref } from "../../routing/router";

const TAB_KEYS: readonly string[] = ["ArrowLeft", "ArrowRight", "Home", "End"];

interface OrgSettingsTab {
  readonly id: string;
  readonly label: string;
}

const TABS: readonly OrgSettingsTab[] = [
  { id: "general", label: "General" },
  { id: "models", label: "Models & Levels" },
  { id: "roles", label: "Roles & Routing" },
  { id: "data", label: "Data & Danger" },
];

function nextTabForKey(
  availableTabs: readonly OrgSettingsTab[],
  activeTab: string,
  key: string,
): OrgSettingsTab | undefined {
  const index = availableTabs.findIndex((tab) => tab.id === activeTab);
  const nextIndex =
    key === "Home"
      ? 0
      : key === "End"
        ? availableTabs.length - 1
        : (index + (key === "ArrowRight" ? 1 : -1) + availableTabs.length) % availableTabs.length;
  return availableTabs[nextIndex];
}

function tabHref(tab: string): string {
  const url = new URL(window.location.href);
  url.searchParams.set("tab", tab);
  return `${url.pathname}${url.search}${url.hash}`;
}

export function OrgSettingsTabs({ isOwner, canManage }: { readonly isOwner: boolean; readonly canManage: boolean }) {
  const href = useLocationHref();
  const requestedTab = new URL(href, window.location.origin).searchParams.get("tab") ?? "general";
  const availableTabs = TABS.filter((tab) => {
    if (tab.id === "models") return isOwner;
    if (tab.id === "data") return canManage;
    return true;
  });
  const activeTab = availableTabs.some((tab) => tab.id === requestedTab) ? requestedTab : "general";

  useEffect(() => {
    if (requestedTab !== activeTab) navigate(tabHref(activeTab), { replace: true });
  }, [activeTab, requestedTab]);

  function selectTab(tab: string) {
    navigate(tabHref(tab));
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (!TAB_KEYS.includes(event.key)) return;
    event.preventDefault();
    const nextTab = nextTabForKey(availableTabs, activeTab, event.key);
    if (!nextTab) return;
    selectTab(nextTab.id);
    document.getElementById(`org-settings-tab-${nextTab.id}`)?.focus();
  }

  return (
    <div
      role="tablist"
      aria-label="Organisation settings"
      className="mb-5 flex flex-wrap gap-2 border-b border-rule pb-2"
    >
      {availableTabs.map((tab) => (
        <button
          key={tab.id}
          id={`org-settings-tab-${tab.id}`}
          type="button"
          role="tab"
          aria-selected={activeTab === tab.id}
          aria-controls={`org-settings-panel-${tab.id}`}
          tabIndex={activeTab === tab.id ? 0 : -1}
          onClick={() => {
            selectTab(tab.id);
          }}
          onKeyDown={handleKeyDown}
          className={`rounded-md px-4 py-2 text-sm font-semibold ${activeTab === tab.id ? "bg-accent-soft text-accent-ink" : "text-ink-2 hover:bg-paper-2"}`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}
