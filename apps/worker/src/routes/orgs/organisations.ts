import { Hono } from "hono";
import { OrganisationSlugSchema } from "@bitig/core";
import { D1OrganisationStore, D1Storage } from "@bitig/storage-d1";
import { z } from "zod";
import type { AppEnv } from "../../index";
import { disconnectRealtimeUser } from "../../realtime";
import { resolveOrgForMember, resolveOrgForOwner } from "../org-access";
import { parseBody, withUser } from "./handler";

const createOrgBodySchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  slug: OrganisationSlugSchema.optional(),
});

const updateOrgBodySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  slug: OrganisationSlugSchema.optional(),
});

export const organisationsRouter = new Hono<AppEnv>();

organisationsRouter.get(
  "/",
  withUser<"/">(async (c, user) => {
    const orgStore = new D1OrganisationStore(c.env.DB);
    const organisations = await orgStore.listForUser(user.id);
    return c.json({ organisations });
  }),
);

organisationsRouter.post(
  "/",
  withUser<"/">(async (c, user) => {
    const parsed = await parseBody(c, createOrgBodySchema);
    if ("response" in parsed) return parsed.response;

    const orgStore = new D1OrganisationStore(c.env.DB);
    const organisation = await orgStore.create(
      {
        name: parsed.data.name,
        ...(parsed.data.slug ? { slug: parsed.data.slug } : {}),
      },
      user.id,
    );

    return c.json({ organisation, role: "owner" as const }, 201);
  }),
);

organisationsRouter.get(
  "/:id",
  withUser<"/:id">(async (c, user) => {
    const { org, membership } = await resolveOrgForMember(c.env.DB, c.req.param("id"), user.id);
    return c.json({ organisation: org, role: membership.role });
  }),
);

organisationsRouter.patch(
  "/:id",
  withUser<"/:id">(async (c, user) => {
    const { orgStore, org, membership } = await resolveOrgForOwner(c.env.DB, c.req.param("id"), user.id);

    const parsed = await parseBody(c, updateOrgBodySchema);
    if ("response" in parsed) return parsed.response;

    const updated = await orgStore.rename(org.id, parsed.data);
    return c.json({ organisation: updated, role: membership.role });
  }),
);

organisationsRouter.delete(
  "/:id",
  withUser<"/:id">(async (c, user) => {
    const { orgStore, org } = await resolveOrgForOwner(c.env.DB, c.req.param("id"), user.id);

    const members = await orgStore.listMembers(org.id);
    await orgStore.delete(org.id);

    for (const member of members) {
      await disconnectRealtimeUser(c.env, org.id, member.userId);
    }

    return c.json({ ok: true });
  }),
);

organisationsRouter.get(
  "/:id/export",
  withUser<"/:id/export">(async (c, user) => {
    const { org } = await resolveOrgForOwner(c.env.DB, c.req.param("id"), user.id);

    const orgStorage = new D1Storage({
      db: c.env.DB,
      bucket: c.env.ATTACHMENTS,
      orgId: org.id,
    });
    const backup = await orgStorage.exportAll();
    return c.json({
      organisation: {
        id: org.id,
        name: org.name,
        slug: org.slug,
      },
      backup,
    });
  }),
);
