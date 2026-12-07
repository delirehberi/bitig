import { useEffect, useState, type SyntheticEvent } from "react";
import type { OrganisationRole } from "@bitig/core";
import { Settings, Users } from "lucide-react";
import { useAuth } from "../../auth/useAuth";
import { Link } from "../../routing/Link";
import { hrefFor, navigate } from "../../routing/router";
import {
  inviteOrganisationMember,
  listOrganisationMembers,
  removeOrganisationMember,
  revokeOrganisationInvitation,
  updateOrganisationMemberRole,
  type OrganisationInvitationItem,
  type OrganisationMemberItem,
} from "../../services/multi-user";
import { InviteMemberSection, MembersListSection, PendingInvitationsSection } from "./OrgMembersSections";

interface OrgMembersViewProps {
  readonly slug: string;
}

function useLoadedOrgMembers(slug: string) {
  const [members, setMembers] = useState<OrganisationMemberItem[]>([]);
  const [invitations, setInvitations] = useState<OrganisationInvitationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    listOrganisationMembers(slug).then(
      (res) => {
        if (!active) return;
        setMembers(res.members);
        setInvitations(res.invitations);
        setError(null);
        setLoading(false);
      },
      (err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Could not load organisation members");
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, [slug]);

  return { members, setMembers, invitations, setInvitations, loading, error, setError };
}

function useInviteFormState(
  slug: string,
  setInvitations: React.Dispatch<React.SetStateAction<OrganisationInvitationItem[]>>,
  setError: (err: string | null) => void,
) {
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<OrganisationRole>("editor");
  const [inviting, setInviting] = useState(false);
  const [latestInviteUrl, setLatestInviteUrl] = useState<string | null>(null);

  async function handleInvite(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!inviteEmail.trim()) return;
    setInviting(true);
    setError(null);
    try {
      const res = await inviteOrganisationMember(slug, {
        email: inviteEmail.trim(),
        role: inviteRole,
      });
      setLatestInviteUrl(res.acceptUrl || `${window.location.origin}/register?invite=${res.token}`);
      setInviteEmail("");
      setInvitations((prev) => [res.invitation, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send invitation");
    } finally {
      setInviting(false);
    }
  }

  return { inviteEmail, setInviteEmail, inviteRole, setInviteRole, inviting, latestInviteUrl, handleInvite };
}

function useMemberMutations(
  slug: string,
  currentUserId: string | undefined,
  refreshAuth: () => Promise<void>,
  data: ReturnType<typeof useLoadedOrgMembers>,
) {
  async function handleRoleChange(userId: string, role: OrganisationRole) {
    data.setError(null);
    try {
      await updateOrganisationMemberRole(slug, userId, role);
      data.setMembers((prev) => prev.map((m) => (m.userId === userId ? { ...m, role } : m)));
      await refreshAuth();
    } catch (err) {
      data.setError(err instanceof Error ? err.message : "Could not update member role");
    }
  }

  async function handleRemoveMember(userId: string) {
    data.setError(null);
    try {
      await removeOrganisationMember(slug, userId);
      if (userId === currentUserId) {
        await refreshAuth();
        navigate(hrefFor({ name: "overview" }), { replace: true });
        return;
      }
      data.setMembers((prev) => prev.filter((m) => m.userId !== userId));
    } catch (err) {
      data.setError(err instanceof Error ? err.message : "Could not remove member");
    }
  }

  async function handleRevokeInvite(id: string) {
    data.setError(null);
    try {
      await revokeOrganisationInvitation(slug, id);
      data.setInvitations((prev) => prev.filter((i) => i.id !== id));
    } catch (err) {
      data.setError(err instanceof Error ? err.message : "Could not revoke invitation");
    }
  }

  return { handleRoleChange, handleRemoveMember, handleRevokeInvite };
}

function OrgMembersHeader({ slug }: { readonly slug: string }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
      <div>
        <h1 className="m-0 flex items-center gap-2 font-display text-2xl font-bold text-ink">
          <Users size={22} aria-hidden="true" className="text-accent-ink" />
          Organisation Members
        </h1>
        <p className="m-0 mt-1 text-sm text-ink-3">
          Members and invitations for <span className="font-mono font-semibold text-ink-2">/{slug}</span>.
        </p>
      </div>
      <Link
        href={hrefFor({ name: "org_settings", slug })}
        className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs font-semibold text-ink-2 hover:text-ink"
      >
        <Settings size={14} aria-hidden="true" />
        Organisation settings
      </Link>
    </div>
  );
}

export function OrgMembersView({ slug }: OrgMembersViewProps) {
  const { profile, memberships, isAdmin, refreshAuth } = useAuth();
  const membership = memberships.find((m) => m.organisation.slug === slug);
  const canManage = isAdmin || membership?.role === "owner";

  const data = useLoadedOrgMembers(slug);
  const invite = useInviteFormState(slug, data.setInvitations, data.setError);
  const mutations = useMemberMutations(slug, profile?.id, refreshAuth, data);

  return (
    <div className="mx-auto max-w-3xl">
      <OrgMembersHeader slug={slug} />
      {data.error && (
        <div
          role="alert"
          className="mb-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger"
        >
          {data.error}
        </div>
      )}
      {canManage && (
        <InviteMemberSection
          email={invite.inviteEmail}
          role={invite.inviteRole}
          inviting={invite.inviting}
          latestInviteUrl={invite.latestInviteUrl}
          onEmailChange={invite.setInviteEmail}
          onRoleChange={invite.setInviteRole}
          onSubmit={(e) => void invite.handleInvite(e)}
        />
      )}
      <MembersListSection
        members={data.members}
        loading={data.loading}
        currentUserId={profile?.id}
        canManage={canManage}
        onRoleChange={(userId, role) => void mutations.handleRoleChange(userId, role)}
        onRemove={(userId) => void mutations.handleRemoveMember(userId)}
      />
      {canManage && data.invitations.length > 0 && (
        <PendingInvitationsSection
          invitations={data.invitations}
          onRevoke={(id) => void mutations.handleRevokeInvite(id)}
        />
      )}
    </div>
  );
}
