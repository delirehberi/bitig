import type { SyntheticEvent } from "react";
import type { OrganisationRole } from "@bitig/core";
import { Building2, Copy, MailPlus, Trash2 } from "lucide-react";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import type { OrganisationInvitationItem, OrganisationMemberItem } from "../../services/multi-user";

interface InviteFormControlsProps {
  readonly email: string;
  readonly role: OrganisationRole;
  readonly inviting: boolean;
  readonly onEmailChange: (email: string) => void;
  readonly onRoleChange: (role: OrganisationRole) => void;
  readonly onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void;
}

function InviteFormControls(props: InviteFormControlsProps) {
  return (
    <form onSubmit={props.onSubmit} className="flex flex-wrap items-end gap-3">
      <div className="min-w-0 flex-1">
        <label htmlFor="invite-email" className="block text-xs font-semibold text-ink-2">
          Email address
        </label>
        <input
          id="invite-email"
          type="email"
          required
          placeholder="teammate@example.com"
          value={props.email}
          onChange={(e) => {
            props.onEmailChange(e.target.value);
          }}
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-sm text-ink"
          disabled={props.inviting}
        />
      </div>
      <div>
        <label htmlFor="invite-role" className="block text-xs font-semibold text-ink-2">
          Role
        </label>
        <select
          id="invite-role"
          value={props.role}
          onChange={(e) => {
            props.onRoleChange(e.target.value as OrganisationRole);
          }}
          className="mt-1 rounded-md border border-rule bg-paper-2 px-2.5 py-1.5 text-xs text-ink"
          disabled={props.inviting}
        >
          <option value="owner">owner</option>
          <option value="editor">editor</option>
          <option value="viewer">viewer</option>
        </select>
      </div>
      <button
        type="submit"
        disabled={props.inviting || !props.email.trim()}
        className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
      >
        {props.inviting ? "Sending\u2026" : "Send invite"}
      </button>
    </form>
  );
}

interface InviteMemberSectionProps extends InviteFormControlsProps {
  readonly latestInviteUrl: string | null;
}

export function InviteMemberSection({ latestInviteUrl, ...formProps }: InviteMemberSectionProps) {
  return (
    <section className="mb-6 rounded-lg border border-rule bg-paper p-5 shadow-xs">
      <h2 className="m-0 mb-2 flex items-center gap-2 font-display text-sm font-bold text-ink">
        <MailPlus size={15} aria-hidden="true" className="text-accent-ink" />
        Invite member by email
      </h2>
      <p className="m-0 mb-3 text-xs text-ink-3">
        Sends an invitation email with a join link (valid for 7 days).
      </p>
      <InviteFormControls {...formProps} />
      {latestInviteUrl && (
        <div className="mt-3 rounded border border-accent/30 bg-accent-soft p-2.5 text-2xs text-accent-ink">
          <div className="font-semibold">Invite link ready:</div>
          <div className="mt-1 flex items-center gap-1.5">
            <code className="flex-1 truncate rounded bg-paper px-2 py-1 font-mono text-ink">
              {latestInviteUrl}
            </code>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(latestInviteUrl);
              }}
              className="inline-flex items-center gap-1 rounded bg-accent px-2 py-1 font-semibold text-paper"
            >
              <Copy size={11} aria-hidden="true" />
              Copy
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

interface MemberRowProps {
  readonly member: OrganisationMemberItem;
  readonly isSelf: boolean;
  readonly canManage: boolean;
  readonly onRoleChange: (userId: string, role: OrganisationRole) => void;
  readonly onRemove: (userId: string) => void;
}

function MemberRowActions({ member, isSelf, canManage, onRoleChange, onRemove }: MemberRowProps) {
  return (
    <div className="flex items-center gap-2">
      {canManage ? (
        <select
          aria-label={`Role for ${member.username}`}
          value={member.role}
          onChange={(e) => {
            onRoleChange(member.userId, e.target.value as OrganisationRole);
          }}
          className="rounded border border-rule bg-paper px-2 py-1 text-xs font-medium text-ink"
        >
          <option value="owner">owner</option>
          <option value="editor">editor</option>
          <option value="viewer">viewer</option>
        </select>
      ) : (
        <span className="rounded-pill border border-rule bg-paper px-2.5 py-0.5 font-mono text-2xs text-ink-2">
          {member.role}
        </span>
      )}
      {(canManage || isSelf) && (
        <button
          type="button"
          onClick={() => {
            onRemove(member.userId);
          }}
          className="inline-flex items-center gap-1 rounded border border-rule bg-paper px-2.5 py-1 text-xs font-medium text-danger hover:bg-danger-soft"
        >
          <Trash2 size={12} aria-hidden="true" />
          {isSelf ? "Leave" : "Remove"}
        </button>
      )}
    </div>
  );
}

function MemberRow(props: MemberRowProps) {
  const { member, isSelf } = props;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-rule bg-paper-2 px-4 py-3 text-xs">
      <div>
        <div className="flex items-center gap-2">
          <span className="font-semibold text-ink">{member.displayName}</span>
          <span className="font-mono text-2xs text-ink-3">@{member.username}</span>
          <span className="text-2xs text-ink-3">{member.email}</span>
          {isSelf && (
            <span className="rounded-pill bg-accent-soft px-2 py-0.5 text-2xs font-semibold text-accent-ink">
              You
            </span>
          )}
        </div>
        <div className="mt-0.5 text-2xs text-ink-3">
          Joined{" "}
          <time dateTime={member.createdAt} title={formatFullTimestamp(member.createdAt)}>
            {formatTimeAgo(member.createdAt)}
          </time>
        </div>
      </div>
      <MemberRowActions {...props} />
    </li>
  );
}

interface MembersListSectionProps {
  readonly members: readonly OrganisationMemberItem[];
  readonly loading: boolean;
  readonly currentUserId: string | undefined;
  readonly canManage: boolean;
  readonly onRoleChange: (userId: string, role: OrganisationRole) => void;
  readonly onRemove: (userId: string) => void;
}

export function MembersListSection(props: MembersListSectionProps) {
  return (
    <section aria-labelledby="org-members-list-heading" className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs">
      <h2
        id="org-members-list-heading"
        className="m-0 mb-4 flex items-center gap-2 font-display text-base font-bold text-ink"
      >
        <Building2 size={16} aria-hidden="true" className="text-accent-ink" />
        Members ({String(props.members.length)})
      </h2>

      {props.loading ? (
        <p className="m-0 text-xs text-ink-3">Loading members…</p>
      ) : props.members.length === 0 ? (
        <p className="m-0 text-xs text-ink-3">No members found.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {props.members.map((m) => (
            <MemberRow
              key={m.userId}
              member={m}
              isSelf={m.userId === props.currentUserId}
              canManage={props.canManage}
              onRoleChange={props.onRoleChange}
              onRemove={props.onRemove}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

interface PendingInvitationsSectionProps {
  readonly invitations: readonly OrganisationInvitationItem[];
  readonly onRevoke: (id: string) => void;
}

export function PendingInvitationsSection({ invitations, onRevoke }: PendingInvitationsSectionProps) {
  return (
    <section aria-labelledby="org-invites-heading" className="rounded-lg border border-rule bg-paper p-6 shadow-xs">
      <h2 id="org-invites-heading" className="m-0 mb-4 font-display text-base font-bold text-ink">
        Pending Invitations ({String(invitations.length)})
      </h2>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {invitations.map((inv) => (
          <li
            key={inv.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-rule bg-paper-2 px-4 py-2.5 text-xs"
          >
            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-ink">{inv.email}</span>
                <span className="rounded bg-paper px-1.5 py-0.5 font-mono text-2xs text-ink-3">{inv.role}</span>
              </div>
              <div className="mt-0.5 text-2xs text-ink-3">
                Expires{" "}
                <time dateTime={inv.expiresAt} title={formatFullTimestamp(inv.expiresAt)}>
                  {formatFullTimestamp(inv.expiresAt)}
                </time>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                onRevoke(inv.id);
              }}
              className="rounded border border-rule bg-paper px-2.5 py-1 text-xs font-medium text-danger hover:bg-danger-soft"
            >
              Revoke
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
