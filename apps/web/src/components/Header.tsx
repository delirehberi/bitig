import type { StorageMode } from "@bitig/core";
import { PanelLeftOpen, Search } from "lucide-react";
import { useState } from "react";
import { useAuth } from "../auth/useAuth";
import { MODE_COPY } from "../domain/modes";
import { useFeatureFlags } from "../hooks/useFeatureFlags";
import type { HealthState } from "../hooks/useHealth";
import { HeaderUserControls } from "./header/HeaderUserControls";
import { NewOrganisationModal } from "./header/NewOrganisationModal";
import { NotificationCenter } from "./notifications/NotificationCenter";

interface HeaderProps {
  readonly mode: StorageMode;
  readonly health: HealthState;
  readonly searchQuery: string;
  readonly onSearchChange: (query: string) => void;
  /** Shown when the left navigation rail is collapsed so the user can reopen it. */
  readonly onExpandRail?: (() => void) | undefined;
}

const ICON_SIZE = 16;

const DOT_CLASS: Record<HealthState["kind"], string> = {
  checking: "bg-rule-strong",
  online: "bg-ok",
  unreachable: "bg-danger",
};

/** Worker health as a dot; the label and storage backend are in its tooltip and for screen readers. */
function WorkerHealthDot({ mode, health }: { readonly mode: StorageMode; readonly health: HealthState }) {
  const state =
    health.kind === "checking"
      ? "Checking worker\u2026"
      : health.kind === "online"
        ? `Worker online \u00b7 v${health.version}`
        : `Worker unreachable \u00b7 ${health.reason}`;
  const label = `${state} \u00b7 ${MODE_COPY[mode].label} storage`;
  return (
    <span role="status" title={label} className="ml-auto inline-flex shrink-0 items-center p-2">
      <span aria-hidden="true" className={`size-2 rounded-pill ${DOT_CLASS[health.kind]}`} />
      <span className="sr-only">{label}</span>
    </span>
  );
}

function HeaderSearchInput({
  value,
  onChange,
}: {
  readonly value: string;
  readonly onChange: (query: string) => void;
}) {
  return (
    <label className="relative flex min-w-0 flex-1 items-center md:max-w-md">
      <span className="sr-only">Search</span>
      <Search size={ICON_SIZE} aria-hidden="true" className="pointer-events-none absolute left-3 text-ink-3" />
      <input
        type="search"
        placeholder="Search tasks and projects…"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        className="w-full min-w-0 rounded-pill border border-rule bg-paper-2 py-2 pr-4 pl-9 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
      />
    </label>
  );
}

export function Header({ mode, health, searchQuery, onSearchChange, onExpandRail }: HeaderProps) {
  const auth = useAuth();
  const { passwordLogin } = useFeatureFlags();
  const [newOrgOpen, setNewOrgOpen] = useState(false);

  return (
    <header className="flex items-center gap-3 border-b border-rule px-5 py-3 md:px-10">
      {onExpandRail && (
        <button
          type="button"
          onClick={onExpandRail}
          aria-label="Expand sidebar"
          title="Expand sidebar"
          className="inline-flex shrink-0 items-center justify-center rounded-md border border-rule bg-paper-2 p-2 text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink focus-visible:outline-focus"
        >
          <PanelLeftOpen size={ICON_SIZE} aria-hidden="true" />
        </button>
      )}
      <HeaderSearchInput value={searchQuery} onChange={onSearchChange} />
      <WorkerHealthDot mode={mode} health={health} />
      {passwordLogin && auth.status === "authenticated" && auth.user && (
        <>
          {/* Keyed so that switching organisation starts from an empty list. */}
          <NotificationCenter key={auth.currentOrg?.id} />
          <HeaderUserControls
            auth={auth}
            user={auth.user}
            onOpenNewOrg={() => {
              setNewOrgOpen(true);
            }}
          />
        </>
      )}
      {newOrgOpen && (
        <NewOrganisationModal
          onClose={() => {
            setNewOrgOpen(false);
          }}
          selectOrg={auth.selectOrg}
          refreshAuth={auth.refreshAuth}
        />
      )}
    </header>
  );
}
