import { Building2, KeyRound, Plus, Settings, Shield, User, Users, type LucideIcon } from "lucide-react";
import type { useAuth } from "../../auth/useAuth";
import { hrefFor, navigate } from "../../routing/router";

type AuthState = ReturnType<typeof useAuth>;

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

function OrgMenuItems({
  currentOrg,
  go,
}: {
  readonly currentOrg: NonNullable<AuthState["currentOrg"]>;
  readonly go: (href: string) => void;
}) {
  return (
    <>
      <div className="my-1.5 border-t border-rule" />
      <div className="px-2.5 py-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">{currentOrg.name}</div>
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
  );
}

function ProfileMenuHeader({ profile }: { readonly profile: NonNullable<AuthState["profile"]> }) {
  return (
    <div className="mb-2 border-b border-rule px-2.5 pb-2">
      <div className="truncate text-xs font-bold text-ink">{profile.displayName}</div>
      <div className="truncate font-mono text-2xs text-ink-3">
        @{profile.username} · {profile.email}
      </div>
    </div>
  );
}

function PersonalMenuItems({ go }: { readonly go: (href: string) => void }) {
  return (
    <>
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
    </>
  );
}

export function UserDropdownMenu({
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
      {profile && <ProfileMenuHeader profile={profile} />}
      <PersonalMenuItems go={go} />
      {currentOrg && <OrgMenuItems currentOrg={currentOrg} go={go} />}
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
