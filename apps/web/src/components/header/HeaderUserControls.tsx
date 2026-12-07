import {
  Building2,
  ChevronDown,
  CircleUserRound,
  KeyRound,
  LogOut,
  Plus,
  Settings,
  Shield,
  User,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import type { useAuth } from "../../auth/useAuth";
import { hrefFor, navigate } from "../../routing/router";

type AuthState = ReturnType<typeof useAuth>;

const ICON_SIZE = 16;

function MenuItemButton({
  icon: Icon,
  label,
  accent,
  onClick,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly accent?: boolean | undefined;
  readonly onClick: () => void;
}) {
  const colorClass = accent ? "text-accent-ink hover:bg-paper-2" : "text-ink-2 hover:bg-paper-2 hover:text-ink";
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium ${colorClass}`}
    >
      <Icon size={14} aria-hidden="true" />
      {label}
    </button>
  );
}

function UserDropdownMenu({
  profile,
  currentOrg,
  isAdmin,
  onClose,
  onOpenNewOrg,
}: {
  readonly profile: AuthState["profile"];
  readonly currentOrg: AuthState["currentOrg"];
  readonly isAdmin: boolean;
  readonly onClose: () => void;
  readonly onOpenNewOrg: () => void;
}) {
  const go = (href: string) => {
    onClose();
    navigate(href);
  };
  return (
    <div
      role="menu"
      aria-label="User menu"
      className="absolute top-full right-0 z-modal mt-2 w-60 rounded-lg border border-rule bg-paper p-2 shadow-lg"
    >
      {profile && (
        <div className="mb-2 border-b border-rule px-2.5 pb-2">
          <div className="truncate text-xs font-bold text-ink">{profile.displayName}</div>
          <div className="truncate font-mono text-2xs text-ink-3">
            @{profile.username} · {profile.email}
          </div>
        </div>
      )}
      <MenuItemButton
        icon={User}
        label="Profile"
        onClick={() => {
          go(hrefFor({ name: "profile" }));
        }}
      />
      <MenuItemButton
        icon={Settings}
        label="Edit profile & account"
        onClick={() => {
          go(hrefFor({ name: "settings_profile" }));
        }}
      />
      <MenuItemButton
        icon={KeyRound}
        label="Sessions & API tokens"
        onClick={() => {
          go(hrefFor({ name: "settings_security" }));
        }}
      />
      {currentOrg && (
        <>
          <div className="my-1.5 border-t border-rule" />
          <div className="px-2.5 py-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">
            {currentOrg.name}
          </div>
          <MenuItemButton
            icon={Users}
            label="Organisation members"
            onClick={() => {
              go(hrefFor({ name: "org_members", slug: currentOrg.slug }));
            }}
          />
          <MenuItemButton
            icon={Building2}
            label="Organisation settings"
            onClick={() => {
              go(hrefFor({ name: "org_settings", slug: currentOrg.slug }));
            }}
          />
        </>
      )}
      <MenuItemButton
        icon={Plus}
        label="New organisation"
        accent
        onClick={() => {
          onClose();
          onOpenNewOrg();
        }}
      />
      {isAdmin && (
        <>
          <div className="my-1.5 border-t border-rule" />
          <MenuItemButton
            icon={Shield}
            label="Platform admin: Users"
            onClick={() => {
              go(hrefFor({ name: "admin_users" }));
            }}
          />
        </>
      )}
    </div>
  );
}

function OrgSwitcher({
  memberships,
  currentOrgSlug,
  currentRole,
  selectOrg,
  onOpenNewOrg,
}: {
  readonly memberships: AuthState["memberships"];
  readonly currentOrgSlug: string;
  readonly currentRole: AuthState["currentRole"];
  readonly selectOrg: (slug: string) => void;
  readonly onOpenNewOrg: () => void;
}) {
  return (
    <div className="flex items-center gap-1">
      <label htmlFor="header-org-switcher" className="sr-only">
        Active organisation
      </label>
      <div className="inline-flex items-center gap-1.5 rounded-pill border border-rule bg-paper-2 px-2.5 py-1 text-xs font-medium text-ink">
        <Building2 size={14} aria-hidden="true" className="text-accent-ink" />
        <select
          id="header-org-switcher"
          aria-label="Active organisation"
          value={currentOrgSlug}
          onChange={(e) => {
            if (e.target.value === "__create_org__") {
              onOpenNewOrg();
              return;
            }
            selectOrg(e.target.value);
          }}
          className="bg-transparent font-semibold text-ink focus:outline-none"
        >
          {memberships.map((m) => (
            <option key={m.organisation.id} value={m.organisation.slug}>
              {m.organisation.name} ({m.role})
            </option>
          ))}
          <option value="__create_org__">+ New organisation…</option>
        </select>
      </div>
      {currentRole === "viewer" && (
        <span
          title="You have read-only viewer access in this organisation"
          className="rounded-pill border border-rule bg-paper-3 px-2 py-0.5 text-2xs font-semibold uppercase tracking-wider text-ink-3"
        >
          Read-only
        </span>
      )}
    </div>
  );
}

function UserMenuButton({
  avatarUrl,
  user,
  isAdmin,
  menuOpen,
  onToggle,
}: {
  readonly avatarUrl: string | null | undefined;
  readonly user: string;
  readonly isAdmin: boolean;
  readonly menuOpen: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={menuOpen}
      aria-haspopup="menu"
      className="flex items-center gap-2 whitespace-nowrap rounded-pill border border-rule bg-paper-2 px-3 py-1.5 text-sm font-medium text-ink hover:bg-paper-3 focus-visible:outline-focus"
    >
      {avatarUrl ? (
        <img src={avatarUrl} alt="" className="size-4 rounded-pill object-cover" />
      ) : (
        <CircleUserRound size={ICON_SIZE} aria-hidden="true" className="text-accent-ink" />
      )}
      <span>{user}</span>
      {isAdmin && (
        <span className="rounded-pill bg-accent-soft px-1.5 py-0.5 text-2xs font-bold uppercase text-accent-ink">
          Admin
        </span>
      )}
      <ChevronDown size={12} aria-hidden="true" className="text-ink-3" />
    </button>
  );
}

export function HeaderUserControls({
  auth,
  user,
  onOpenNewOrg,
}: {
  readonly auth: AuthState;
  readonly user: string;
  readonly onOpenNewOrg: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { profile, memberships, currentOrg, currentRole, isAdmin, selectOrg, logout } = auth;

  return (
    <div className="relative flex items-center gap-2">
      {memberships.length > 0 && currentOrg && (
        <OrgSwitcher
          memberships={memberships}
          currentOrgSlug={currentOrg.slug}
          currentRole={currentRole}
          selectOrg={selectOrg}
          onOpenNewOrg={onOpenNewOrg}
        />
      )}
      <UserMenuButton
        avatarUrl={profile?.avatarUrl}
        user={user}
        isAdmin={isAdmin}
        menuOpen={menuOpen}
        onToggle={() => {
          setMenuOpen((prev) => !prev);
        }}
      />
      <button
        type="button"
        onClick={() => void logout()}
        title="Sign out"
        aria-label="Sign out"
        className="flex items-center justify-center rounded-pill border border-rule p-2 text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
      >
        <LogOut size={ICON_SIZE} aria-hidden="true" />
      </button>
      {menuOpen && (
        <UserDropdownMenu
          profile={profile}
          currentOrg={currentOrg}
          isAdmin={isAdmin}
          onClose={() => {
            setMenuOpen(false);
          }}
          onOpenNewOrg={onOpenNewOrg}
        />
      )}
    </div>
  );
}
