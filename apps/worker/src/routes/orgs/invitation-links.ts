import { Hono } from "hono";
import { NotFoundError } from "@bitig/core";
import { D1InvitationStore, D1OrganisationStore } from "@bitig/storage-d1";
import { z } from "zod";
import { sha256Hex } from "../../auth-crypto";
import type { AppEnv } from "../../index";
import { parseBody, withUser } from "./handler";

const acceptInvitationBodySchema = z.object({
  token: z.string().trim().min(1),
});

export const invitationsPublicRouter = new Hono<AppEnv>();

invitationsPublicRouter.get("/info", async (c) => {
  const rawToken = c.req.query("token")?.trim() ?? "";
  if (!rawToken) {
    return c.json({ error: "validation_error", message: "Missing token parameter" }, 400);
  }
  const tokenHash = await sha256Hex(rawToken);
  const invStore = new D1InvitationStore(c.env.DB);
  const inv = await invStore.getByTokenHash(tokenHash);
  if (!inv) {
    return c.json({ error: "not_found", message: "Invitation is invalid or expired" }, 404);
  }
  return c.json({
    invitation: {
      id: inv.id,
      orgId: inv.orgId,
      orgName: inv.orgName,
      orgSlug: inv.orgSlug,
      email: inv.email,
      role: inv.role,
      expiresAt: inv.expiresAt,
    },
  });
});

export const invitationsAcceptRouter = new Hono<AppEnv>();

invitationsAcceptRouter.post(
  "/accept",
  withUser<"/accept">(async (c, user) => {
    const parsed = await parseBody(c, acceptInvitationBodySchema);
    if ("response" in parsed) return parsed.response;

    const tokenHash = await sha256Hex(parsed.data.token);
    const invStore = new D1InvitationStore(c.env.DB);
    const inv = await invStore.getByTokenHash(tokenHash);
    if (!inv) {
      return c.json(
        { error: "invalid_invitation", message: "Invitation is invalid, expired, or already used" },
        400,
      );
    }

    if (inv.email.toLowerCase() !== user.email.toLowerCase()) {
      return c.json(
        {
          error: "email_mismatch",
          message: `This invitation was sent to ${inv.email}, but you are signed in as ${user.email}`,
        },
        403,
      );
    }

    const orgStore = new D1OrganisationStore(c.env.DB);
    const org = await orgStore.getById(inv.orgId);
    if (!org) {
      throw new NotFoundError("organisation", inv.orgId);
    }

    const existing = await orgStore.getMembership(org.id, user.id);
    if (!existing) {
      await orgStore.addMember(org.id, user.id, inv.role);
    }
    await invStore.accept(inv.id);

    return c.json({
      ok: true,
      orgId: org.id,
      role: existing ? existing.role : inv.role,
      organisation: org,
    });
  }),
);
