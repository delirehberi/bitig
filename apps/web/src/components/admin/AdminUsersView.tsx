import type { PlatformRole, UserStatus } from "@bitig/core";
import { Building2, Shield } from "lucide-react";
import { useEffect, useState } from "react";
import { useAuth } from "../../auth/useAuth";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import {
  deleteAdminUser,
  listAdminOrganisations,
  listAdminUsers,
  updateAdminUser,
  type AdminOrganisationItem,
  type AdminUserItem,
} from "../../services/multi-user";
import { AdminCreateUserSection } from "./AdminCreateUserSection";
import { AdminUsersListSection } from "./AdminUsersListSection";

async function fetchAdminSnapshot(search: string, roleFilter: "" | PlatformRole, statusFilter: "" | UserStatus) {
  return Promise.all([
    listAdminUsers({
      ...(search.trim() ? { search: search.trim() } : {}),
      ...(roleFilter ? { platformRole: roleFilter } : {}),
      ...(statusFilter ? { status: statusFilter } : {}),
    }),
    listAdminOrganisations(),
  ]);
}

function useAdminData(isAdmin: boolean, search: string, roleFilter: "" | PlatformRole, statusFilter: "" | UserStatus) {
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [orgs, setOrgs] = useState<AdminOrganisationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    fetchAdminSnapshot(search, roleFilter, statusFilter).then(
      ([userRes, orgRes]) => {
        if (!active) return;
        setUsers(userRes.users);
        setOrgs(orgRes.organisations);
        setError(null);
        setLoading(false);
      },
      (err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Could not load platform users");
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, [isAdmin, search, roleFilter, statusFilter]);

  async function updateUser(id: string, patch: { platformRole?: PlatformRole; status?: UserStatus }) {
    setError(null);
    try {
      const updated = await updateAdminUser(id, patch);
      setUsers((prev) => prev.map((u) => (u.id === id ? { ...u, ...updated.user } : u)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update user");
    }
  }

  async function removeUser(id: string) {
    setError(null);
    try {
      await deleteAdminUser(id);
      setUsers((prev) => prev.filter((u) => u.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete user");
    }
  }

  return { users, setUsers, orgs, loading, error, setError, updateUser, removeUser };
}

function AdminOrganisationsSection({ orgs }: { readonly orgs: readonly AdminOrganisationItem[] }) {
  return (
    <section aria-labelledby="admin-orgs-heading" className="rounded-lg border border-rule bg-paper p-6 shadow-xs">
      <h2
        id="admin-orgs-heading"
        className="m-0 mb-4 flex items-center gap-2 font-display text-base font-bold text-ink"
      >
        <Building2 size={16} aria-hidden="true" className="text-accent-ink" />
        All Organisations ({String(orgs.length)})
      </h2>
      {orgs.length === 0 ? (
        <p className="m-0 text-xs text-ink-3">No organisations found.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {orgs.map((org) => (
            <li
              key={org.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-rule bg-paper-2 px-4 py-2.5 text-xs"
            >
              <div className="flex items-center gap-2">
                <span className="font-semibold text-ink">{org.name}</span>
                <span className="font-mono text-2xs text-ink-3">/{org.slug}</span>
              </div>
              <span className="text-2xs text-ink-3">
                Created{" "}
                <time dateTime={org.createdAt} title={formatFullTimestamp(org.createdAt)}>
                  {formatTimeAgo(org.createdAt)}
                </time>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AdminPageHeader({ error }: { readonly error: string | null }) {
  return (
    <>
      <div className="mb-6">
        <h1 className="m-0 flex items-center gap-2 font-display text-2xl font-bold text-ink">
          <Shield size={22} aria-hidden="true" className="text-accent-ink" />
          Platform Administration
        </h1>
        <p className="m-0 mt-1 text-sm text-ink-3">
          Manage platform users, administrator roles, account status, and organisations.
        </p>
      </div>
      {error && (
        <div
          role="alert"
          className="mb-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger"
        >
          {error}
        </div>
      )}
    </>
  );
}

export function AdminUsersView() {
  const { isAdmin, profile } = useAuth();
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<"" | PlatformRole>("");
  const [statusFilter, setStatusFilter] = useState<"" | UserStatus>("");
  const state = useAdminData(isAdmin, search, roleFilter, statusFilter);

  if (!isAdmin) {
    return (
      <div role="alert" className="rounded-lg border border-danger/30 bg-danger-soft p-6 text-sm text-danger">
        Platform administrator privileges are required to view this page.
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl">
      <AdminPageHeader error={state.error} />
      <AdminCreateUserSection
        onUserCreated={(u) => {
          state.setUsers((prev) => [u, ...prev]);
        }}
        onError={state.setError}
      />
      <AdminUsersListSection
        users={state.users}
        currentUserId={profile?.id}
        loading={state.loading}
        search={search}
        roleFilter={roleFilter}
        statusFilter={statusFilter}
        onSearchChange={setSearch}
        onRoleFilterChange={setRoleFilter}
        onStatusFilterChange={setStatusFilter}
        onUpdateUser={(id, patch) => void state.updateUser(id, patch)}
        onDeleteUser={(id) => void state.removeUser(id)}
      />
      <AdminOrganisationsSection orgs={state.orgs} />
    </div>
  );
}
