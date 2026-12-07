import { Hono } from "hono";
import { OrganisationRoleSchema, hasMinimumOrgRole } from "@bitig/core";
import { D1AccessTokenStore, D1InvitationStore, D1UserStore } from "@bitig/storage-d1";
import { z } from "zod";
import { ForbiddenRoleError } from "../../auth";
import type { AppEnv } from "../../index";
import { disconnectRealtimeUser } from "../../realtime";
import { resolveOrgForMember, resolveOrgForOwner } from "../org-access";
import { parseBody, withUser } from "./handler";

const updateMemberRoleBodySchema = z.object({
  role: OrganisationRoleSchema,
});

export const membersRouter = new Hono<AppEnv>();

membersRouter.get(
  "/:id/members",
  withUser<"/:id/members">(async (c, user) => {
    const { orgStore, org } = await resolveOrgForMember(c.env.DB, c.req.param("id"), user.id);
    const invStore = new D1InvitationStore(c.env.DB);
    const userStore = new D1UserStore(c.env.DB);
    const [rawMembers, invitations] = await Promise.all([
      orgStore.listMembers(org.id),
      invStore.listPendingForOrg(org.id),
    ]);

    const members = await Promise.all(
      rawMembers.map(async (m) => {
        const memberUser = await userStore.getById(m.userId);
        return {
          ...m,
          email: memberUser?.email ?? "",
          username: memberUser?.username ?? m.userId,
          displayName: memberUser?.displayName ?? m.userId,
          ...(memberUser?.avatarUrl !== undefined ? { avatarUrl: memberUser.avatarUrl } : {}),
        };
      }),
    );

    return c.json({ members, invitations });
  }),
);

membersRouter.patch(
  "/:id/members/:userId",
  withUser<"/:id/members/:userId">(async (c, user) => {
    const { orgStore, org } = await resolveOrgForOwner(c.env.DB, c.req.param("id"), user.id);

    const parsed = await parseBody(c, updateMemberRoleBodySchema);
    if ("response" in parsed) return parsed.response;

    const targetUserId = c.req.param("userId");
    const updated = await orgStore.updateMemberRole(org.id, targetUserId, parsed.data.role);
    return c.json({ membership: updated });
  }),
);

membersRouter.delete(
  "/:id/members/:userId",
  withUser<"/:id/members/:userId">(async (c, user) => {
    const { orgStore, org, membership } = await resolveOrgForMember(
      c.env.DB,
      c.req.param("id"),
      user.id,
    );
    const targetUserId = c.req.param("userId");
    const isSelf = targetUserId === user.id;
    if (!isSelf && !hasMinimumOrgRole(membership.role, "owner")) {
      throw new ForbiddenRoleError("owner role required");
    }

    await orgStore.removeMember(org.id, targetUserId);
    const tokenStore = new D1AccessTokenStore(c.env.DB);
    await tokenStore.revokeAllForUserInOrg(targetUserId, org.id);
    await disconnectRealtimeUser(c.env, org.id, targetUserId);

    return c.json({ ok: true });
  }),
);
