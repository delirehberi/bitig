import {
  BookOpen,
  Building2,
  ChartNoAxesColumn,
  FolderKanban,
  ListOrdered,
  ListTodo,
  MessagesSquare,
  PanelLeftClose,
  Settings,
  Shield,
  Sprout,
  User,
  Users,
  Webhook,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useAuth } from "../auth/useAuth";
import { useBuildInfo } from "../hooks/useBuildInfo";
import { Link } from "../routing/Link";
import { hrefFor } from "../routing/router";
import { APP_VERSION } from "../services/app-version";
import type { BuildInfo } from "../services/build-info";

export type NavigationTab =
  | "overview"
  | "projects"
  | "project"
  | "tasks"
  | "task"
  | "conversations"
  | "project_conversations"
  | "queue"
  | "webhooks"
  | "reports"
  | "settings"
  | "profile"
  | "settings_profile"
  | "settings_security"
  | "org_settings"
  | "org_members"
  | "admin_users";

interface NavItem {
  readonly id: "overview" | "projects" | "tasks" | "conversations" | "queue" | "webhooks" | "reports" | "settings";
  readonly label: string;
  readonly icon: LucideIcon;
}

const NAV_ITEMS: readonly NavItem[] = [
  { id: "overview", label: "Overview", icon: Sprout },
  { id: "projects", label: "Projects", icon: FolderKanban },
  { id: "tasks", label: "Tasks", icon: ListTodo },
  { id: "conversations", label: "Conversations", icon: MessagesSquare },
  { id: "queue", label: "Queue", icon: ListOrdered },
  { id: "webhooks", label: "Webhooks", icon: Webhook },
  { id: "reports", label: "Reports", icon: ChartNoAxesColumn },
  { id: "settings", label: "Settings", icon: Settings },
];

const ICON_SIZE = 18;
const COMMIT_DISPLAY_LENGTH = 12;

/** Tooltip for the version label: the Worker's commit and build, or nothing when it could not be read. */
function buildTooltip(info: BuildInfo | undefined): string | undefined {
  if (info === undefined) return undefined;
  const commit = info.commit.slice(0, COMMIT_DISPLAY_LENGTH);
  return `Worker build ${commit}${info.dirty ? " (uncommitted changes)" : ""} \u00b7 ${info.buildId}`;
}

function resolvePrimaryActiveTab(activeTab: NavigationTab | undefined): NavigationTab | undefined {
  if (activeTab === "task") return "tasks";
  if (activeTab === "project") return "projects";
  if (activeTab === "project_conversations") return "conversations";
  return activeTab;
}

function SecondaryNavLink({
  href,
  active,
  icon: Icon,
  label,
}: {
  readonly href: string;
  readonly active: boolean;
  readonly icon: LucideIcon;
  readonly label: string;
}) {
  const stateClass = active ? "bg-paper text-ink shadow-xs" : "text-ink-2 hover:bg-paper-3 hover:text-ink";
  return (
    <li>
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        className={`flex w-full items-center gap-3 whitespace-nowrap rounded-md px-3 py-2 text-xs font-semibold transition-colors ${stateClass}`}
      >
        <Icon size={16} aria-hidden="true" className="text-ink-3" />
        {label}
      </Link>
    </li>
  );
}

function AccountOrgNavSection({
  activeTab,
  orgSlug,
  hasProfile,
  isAdmin,
}: {
  readonly activeTab: NavigationTab | undefined;
  readonly orgSlug: string | undefined;
  readonly hasProfile: boolean;
  readonly isAdmin: boolean;
}) {
  const isProfileTab = activeTab === "profile" || activeTab === "settings_profile" || activeTab === "settings_security";
  return (
    <div className="mt-6 hidden border-t border-rule pt-4 md:block">
      <p className="m-0 mb-2 px-3 text-2xs font-semibold uppercase tracking-wider text-ink-3">Account & Org</p>
      <ul className="flex flex-col gap-1">
        {orgSlug !== undefined && (
          <>
            <SecondaryNavLink
              href={hrefFor({ name: "org_members", slug: orgSlug })}
              active={activeTab === "org_members"}
              icon={Users}
              label="Members"
            />
            <SecondaryNavLink
              href={hrefFor({ name: "org_settings", slug: orgSlug })}
              active={activeTab === "org_settings"}
              icon={Building2}
              label="Org Settings"
            />
          </>
        )}
        {hasProfile && (
          <SecondaryNavLink href={hrefFor({ name: "profile" })} active={isProfileTab} icon={User} label="Profile" />
        )}
        {isAdmin && (
          <SecondaryNavLink
            href={hrefFor({ name: "admin_users" })}
            active={activeTab === "admin_users"}
            icon={Shield}
            label="Admin Users"
          />
        )}
      </ul>
    </div>
  );
}

function PrimaryNavList({ primaryActiveTab }: { readonly primaryActiveTab: NavigationTab | undefined }) {
  return (
    <ul className="flex flex-row flex-wrap gap-1 md:flex-col">
      {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
        const isActive = primaryActiveTab === id;
        const stateClass = isActive ? "bg-paper text-ink shadow-xs" : "text-ink-2 hover:bg-paper-3 hover:text-ink";
        return (
          <li key={id}>
            <Link
              href={hrefFor({ name: id })}
              aria-current={isActive ? "page" : undefined}
              className={`flex w-full items-center gap-3 whitespace-nowrap rounded-md px-3 py-2 text-sm font-semibold transition-colors ${stateClass}`}
            >
              <Icon size={ICON_SIZE} aria-hidden="true" className={isActive ? "text-accent-ink" : "text-ink-3"} />
              {label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

interface RailProps {
  /** The section the current page belongs to; none on pages outside the nav, such as sign-in. */
  readonly activeTab?: NavigationTab | undefined;
  /** Collapses the left navigation rail so the main view gets the full width. */
  readonly onCollapse?: (() => void) | undefined;
}

export function Rail({ activeTab, onCollapse }: RailProps) {
  const { currentOrg, isAdmin, profile } = useAuth();
  const buildInfo = useBuildInfo();
  const primaryActiveTab = resolvePrimaryActiveTab(activeTab);
  const showAccountSection = Boolean(currentOrg ?? profile) || isAdmin;
  const readyInfo = buildInfo.kind === "ready" ? buildInfo.info : undefined;

  return (
    <aside className="flex flex-col gap-6 border-rule bg-paper-2 px-4 py-5 md:sticky md:top-0 md:h-dvh md:border-r md:py-6">
      <div className="flex items-center justify-between gap-3 px-2">
        <img src="/logo.svg" alt="bitig" width={81} height={32} />
        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
            className="inline-flex items-center justify-center rounded-md p-1.5 text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink focus-visible:outline-focus"
          >
            <PanelLeftClose size={ICON_SIZE} aria-hidden="true" />
          </button>
        )}
      </div>

      <nav aria-label="Primary">
        <PrimaryNavList primaryActiveTab={primaryActiveTab} />
        {showAccountSection && (
          <AccountOrgNavSection
            activeTab={activeTab}
            orgSlug={currentOrg?.slug}
            hasProfile={profile !== null}
            isAdmin={isAdmin}
          />
        )}
        <ul className="mt-6 flex flex-col gap-1 border-t border-rule pt-4">
          <SecondaryNavLink href={hrefFor({ name: "docs" })} active={false} icon={BookOpen} label="Docs" />
        </ul>
      </nav>

      <p className="mt-auto hidden px-2 text-xs text-ink-3 md:block" title={buildTooltip(readyInfo)}>
        <span className="tabular-nums">v{APP_VERSION}</span> · built for MCP
      </p>
    </aside>
  );
}
