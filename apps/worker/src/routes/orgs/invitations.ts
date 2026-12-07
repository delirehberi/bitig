import { Hono } from "hono";
import { NotFoundError, OrganisationRoleSchema, ValidationError } from "@bitig/core";
import { D1InvitationStore, D1OrganisationStore, D1UserStore } from "@bitig/storage-d1";
import { z } from "zod";
import { generateOpaqueToken, sha256Hex } from "../../auth-crypto";
import type { AppEnv } from "../../index";
import { buildInvitationEmail } from "../../mailer";
import { resolveOrgForMember, resolveOrgForOwner } from "../org-access";
import { parseBody, withUser } from "./handler";

async function assertNotMember(db: D1Database, orgId: string, email: string): Promise<void> {
  const existingUser = await new D1UserStore(db).getByEmail(email);
  if (!existingUser) return;
  if (!(await new D1OrganisationStore(db).getMembership(orgId, existingUser.id))) return;
  throw new ValidationError("createInvitation", [
    {
      code: "custom",
      path: ["email"],
      message: `User ${email} is already a member of this organisation`,
      input: email,
    },
  ]);
}

const createInvitationBodySchema = z.object({
  email: z.email(),
  role: OrganisationRoleSchema.default("editor"),
});

export const invitationsRouter = new Hono<AppEnv>();

invitationsRouter.get(
  "/:id/invitations",
  withUser<"/:id/invitations">(async (c, user) => {
    const { org } = await resolveOrgForMember(c.env.DB, c.req.param("id"), user.id);
    const invStore = new D1InvitationStore(c.env.DB);
    const invitations = await invStore.listPendingForOrg(org.id);
    return c.json({ invitations });
  }),
);

invitationsRouter.post(
  "/:id/invitations",
  withUser<"/:id/invitations">(async (c, user) => {
    const { org } = await resolveOrgForOwner(c.env.DB, c.req.param("id"), user.id);

    const parsed = await parseBody(c, createInvitationBodySchema);
    if ("response" in parsed) return parsed.response;

    const email = parsed.data.email.trim().toLowerCase();
    await assertNotMember(c.env.DB, org.id, email);

    const rawToken = generateOpaqueToken(24);
    const invitation = await new D1InvitationStore(c.env.DB).create({
      orgId: org.id,
      email,
      role: parsed.data.role,
      tokenHash: await sha256Hex(rawToken),
      invitedBy: user.id,
    });

    const requestUrl = new URL(c.req.url);
    const origin = c.req.header("Origin") ?? `${requestUrl.protocol}//${requestUrl.host}`;
    const acceptUrl = `${origin}/login?invite=${encodeURIComponent(rawToken)}`;

    await c.get("mailer").send(
      buildInvitationEmail({
        to: email,
        orgName: org.name,
        inviterName: user.displayName || user.username,
        role: parsed.data.role,
        acceptUrl,
      }),
    );

    return c.json({ invitation, token: rawToken, acceptUrl }, 201);
  }),
);

invitationsRouter.delete(
  "/:id/invitations/:invId",
  withUser<"/:id/invitations/:invId">(async (c, user) => {
    const { org } = await resolveOrgForOwner(c.env.DB, c.req.param("id"), user.id);

    const invStore = new D1InvitationStore(c.env.DB);
    const revoked = await invStore.revoke(c.req.param("invId"), org.id);
    if (!revoked) {
      throw new NotFoundError("invitation", c.req.param("invId"));
    }
    return c.json({ ok: true });
  }),
);
