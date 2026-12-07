import { Building2, ChevronDown, CircleUserRound, LogOut } from "lucide-react";
import { useState } from "react";
import type { useAuth } from "../../auth/useAuth";
import { UserDropdownMenu } from "./UserDropdownMenu";

type AuthState = ReturnType<typeof useAuth>;

const ICON_SIZE = 16;

function ViewerBadge() {
  return (
    <span
      title="You have read-only viewer access in this organisation"
      className="rounded-pill border border-rule bg-paper-3 px-2 py-0.5 text-2xs font-semibold uppercase tracking-wider text-ink-3"
    >
      Read-only
    </span>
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
            if (e.target.value === "__create_org__") onOpenNewOrg();
            else selectOrg(e.target.value);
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
      {currentRole === "viewer" && <ViewerBadge />}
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

function SignOutButton({ onLogout }: { readonly onLogout: () => void }) {
  return (
    <button
      type="button"
      onClick={onLogout}
      title="Sign out"
      aria-label="Sign out"
      className="flex items-center justify-center rounded-pill border border-rule p-2 text-ink-3 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
    >
      <LogOut size={ICON_SIZE} aria-hidden="true" />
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
      <SignOutButton onLogout={() => void logout()} />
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
