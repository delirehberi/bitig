import type { PlatformRole, UserStatus } from "@bitig/core";
import { Search, Trash2 } from "lucide-react";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import type { AdminUserItem } from "../../services/multi-user";

interface AdminUsersFilterBarProps {
  readonly search: string;
  readonly roleFilter: "" | PlatformRole;
  readonly statusFilter: "" | UserStatus;
  readonly onSearchChange: (v: string) => void;
  readonly onRoleFilterChange: (v: "" | PlatformRole) => void;
  readonly onStatusFilterChange: (v: "" | UserStatus) => void;
}

function AdminUsersFilterBar(props: AdminUsersFilterBarProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="relative flex items-center">
        <Search size={13} aria-hidden="true" className="pointer-events-none absolute left-2.5 text-ink-3" />
        <input
          type="search"
          placeholder="Filter users…"
          value={props.search}
          onChange={(e) => {
            props.onSearchChange(e.target.value);
          }}
          className="rounded-md border border-rule bg-paper-2 py-1 pr-3 pl-7 text-xs text-ink"
        />
      </label>
      <select
        aria-label="Filter by platform role"
        value={props.roleFilter}
        onChange={(e) => {
          props.onRoleFilterChange(e.target.value as "" | PlatformRole);
        }}
        className="rounded-md border border-rule bg-paper-2 px-2.5 py-1 text-xs text-ink"
      >
        <option value="">All roles</option>
        <option value="admin">admin</option>
        <option value="user">user</option>
      </select>
      <select
        aria-label="Filter by account status"
        value={props.statusFilter}
        onChange={(e) => {
          props.onStatusFilterChange(e.target.value as "" | UserStatus);
        }}
        className="rounded-md border border-rule bg-paper-2 px-2.5 py-1 text-xs text-ink"
      >
        <option value="">All statuses</option>
        <option value="active">active</option>
        <option value="disabled">disabled</option>
      </select>
    </div>
  );
}

interface AdminUserRowProps {
  readonly user: AdminUserItem;
  readonly isSelf: boolean;
  readonly onUpdate: (id: string, patch: { platformRole?: PlatformRole; status?: UserStatus }) => void;
  readonly onDelete: (id: string) => void;
}

function AdminUserRowActions({ user, isSelf, onUpdate, onDelete }: AdminUserRowProps) {
  return (
    <div className="flex items-center gap-2">
      <select
        aria-label={`Platform role for ${user.username}`}
        value={user.platformRole}
        disabled={isSelf}
        onChange={(e) => {
          onUpdate(user.id, { platformRole: e.target.value as PlatformRole });
        }}
        className="rounded border border-rule bg-paper px-2 py-1 text-xs text-ink disabled:opacity-50"
      >
        <option value="user">user</option>
        <option value="admin">admin</option>
      </select>
      <select
        aria-label={`Status for ${user.username}`}
        value={user.status}
        disabled={isSelf}
        onChange={(e) => {
          onUpdate(user.id, { status: e.target.value as UserStatus });
        }}
        className="rounded border border-rule bg-paper px-2 py-1 text-xs text-ink disabled:opacity-50"
      >
        <option value="active">active</option>
        <option value="disabled">disabled</option>
      </select>
      {!isSelf && (
        <button
          type="button"
          onClick={() => {
            onDelete(user.id);
          }}
          aria-label={`Delete user ${user.username}`}
          className="inline-flex items-center gap-1 rounded border border-rule bg-paper px-2.5 py-1 text-xs font-medium text-danger hover:bg-danger-soft"
        >
          <Trash2 size={12} aria-hidden="true" />
          Delete
        </button>
      )}
    </div>
  );
}

function AdminUserRow(props: AdminUserRowProps) {
  const { user } = props;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-rule bg-paper-2 px-4 py-3 text-xs">
      <div>
        <div className="flex items-center gap-2">
          <span className="font-semibold text-ink">{user.displayName}</span>
          <span className="font-mono text-2xs text-ink-3">@{user.username}</span>
          <span className="text-2xs text-ink-3">{user.email}</span>
        </div>
        <div className="mt-0.5 text-2xs text-ink-3">
          Created{" "}
          <time dateTime={user.createdAt} title={formatFullTimestamp(user.createdAt)}>
            {formatTimeAgo(user.createdAt)}
          </time>
          {user.lastLoginAt && (
            <>
              {" \u00b7 Last login "}
              <time dateTime={user.lastLoginAt} title={formatFullTimestamp(user.lastLoginAt)}>
                {formatTimeAgo(user.lastLoginAt)}
              </time>
            </>
          )}
        </div>
      </div>
      <AdminUserRowActions {...props} />
    </li>
  );
}

interface AdminUsersListSectionProps extends AdminUsersFilterBarProps {
  readonly users: readonly AdminUserItem[];
  readonly currentUserId: string | undefined;
  readonly loading: boolean;
  readonly onUpdateUser: (id: string, patch: { platformRole?: PlatformRole; status?: UserStatus }) => void;
  readonly onDeleteUser: (id: string) => void;
}

export function AdminUsersListSection(props: AdminUsersListSectionProps) {
  return (
    <section
      aria-labelledby="admin-users-heading"
      className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 id="admin-users-heading" className="m-0 font-display text-base font-bold text-ink">
          Users ({String(props.users.length)})
        </h2>
        <AdminUsersFilterBar
          search={props.search}
          roleFilter={props.roleFilter}
          statusFilter={props.statusFilter}
          onSearchChange={props.onSearchChange}
          onRoleFilterChange={props.onRoleFilterChange}
          onStatusFilterChange={props.onStatusFilterChange}
        />
      </div>
      {props.loading ? (
        <p className="m-0 text-xs text-ink-3">Loading users…</p>
      ) : props.users.length === 0 ? (
        <p className="m-0 text-xs text-ink-3">No matching users found.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {props.users.map((u) => (
            <AdminUserRow
              key={u.id}
              user={u}
              isSelf={u.id === props.currentUserId}
              onUpdate={props.onUpdateUser}
              onDelete={props.onDeleteUser}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
