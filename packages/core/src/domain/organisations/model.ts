import { z } from "zod";
import { IdSchema, TimestampSchema } from "../schemas";
import type { RuntimeDeps } from "../../runtime/ids";
import { defaultRuntimeDeps, toTimestamp } from "../../runtime/ids";
import { parseOrThrow } from "../errors";

const ORGANISATION_ROLES = ["viewer", "editor", "owner"] as const;

export const OrganisationRoleSchema = z.enum(ORGANISATION_ROLES);

export type OrganisationRole = z.output<typeof OrganisationRoleSchema>;

const ORGANISATION_ROLE_WEIGHT: Record<OrganisationRole, number> = {
  viewer: 1,
  editor: 2,
  owner: 3,
};

export function hasMinimumOrgRole(actual: OrganisationRole, minimum: OrganisationRole): boolean {
  return ORGANISATION_ROLE_WEIGHT[actual] >= ORGANISATION_ROLE_WEIGHT[minimum];
}

const ORGANISATION_NAME_MAX = 120;

const ORGANISATION_SLUG_MIN = 2;

const ORGANISATION_SLUG_MAX = 60;

const ORGANISATION_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

export const DEFAULT_ORGANISATION_ID = "01a10000-0000-7000-8000-000000000001";

export const DEFAULT_ORGANISATION_SLUG = "default";

export const DEFAULT_ORGANISATION_NAME = "Default Organisation";

export const BOOTSTRAP_ADMIN_USER_ID = "01a10000-0000-7000-8000-000000000000";

export const OrganisationNameSchema = z.string().trim().min(1).max(ORGANISATION_NAME_MAX);

export const OrganisationSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(ORGANISATION_SLUG_MIN)
  .max(ORGANISATION_SLUG_MAX)
  .regex(
    ORGANISATION_SLUG_PATTERN,
    "Organisation slug must be 2-60 lowercase letters, digits or hyphens, and start and end with a letter or digit",
  );

const OrganisationSchema = z.strictObject({
  id: IdSchema,
  name: OrganisationNameSchema,
  slug: OrganisationSlugSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});

export type Organisation = z.output<typeof OrganisationSchema>;

export const MembershipSchema = z.strictObject({
  orgId: IdSchema,
  userId: IdSchema,
  role: OrganisationRoleSchema,
  createdAt: TimestampSchema,
});

export type Membership = z.output<typeof MembershipSchema>;

export interface UserOrganisationMembership {
  readonly organisation: Organisation;
  readonly role: OrganisationRole;
  readonly joinedAt: string;
}

const CreateOrganisationInputSchema = z.strictObject({
  id: IdSchema.optional(),
  name: OrganisationNameSchema,
  slug: OrganisationSlugSchema.optional(),
});

export type CreateOrganisationInput = z.input<typeof CreateOrganisationInputSchema>;

const UpdateOrganisationInputSchema = z
  .strictObject({
    name: OrganisationNameSchema.optional(),
    slug: OrganisationSlugSchema.optional(),
  })
  .refine((patch) => patch.name !== undefined || patch.slug !== undefined, {
    message: "Patch must contain at least one field",
  });

export type UpdateOrganisationInput = z.input<typeof UpdateOrganisationInputSchema>;

function deriveOrganisationSlug(name: string, takenSlugs: Iterable<string> = []): string {
  const taken = new Set(takenSlugs);
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const base = cleaned.length >= ORGANISATION_SLUG_MIN ? cleaned : "org";
  if (!taken.has(base)) return base;
  for (let i = 2; i < 10_000; i++) {
    const candidate = `${base}-${String(i)}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base}-${String(Date.now()).slice(-6)}`;
}

export function cloneOrganisation(org: Organisation): Organisation {
  return { ...org };
}

export function cloneMembership(membership: Membership): Membership {
  return { ...membership };
}

export function buildOrganisation(
  input: CreateOrganisationInput,
  deps: RuntimeDeps = defaultRuntimeDeps,
  takenSlugs: Iterable<string> = [],
): Organisation {
  const parsed = parseOrThrow(CreateOrganisationInputSchema, input, "createOrganisation");
  const slug = parsed.slug ?? deriveOrganisationSlug(parsed.name, takenSlugs);
  if (new Set(takenSlugs).has(slug)) {
    parseOrThrow(z.never(), slug, "createOrganisation: slug already taken");
  }
  const now = toTimestamp(deps.clock());
  return parseOrThrow(
    OrganisationSchema,
    {
      id: parsed.id ?? deps.generateId(),
      name: parsed.name,
      slug,
      createdAt: now,
      updatedAt: now,
    },
    "createOrganisation result",
  );
}

export function applyOrganisationPatch(
  org: Organisation,
  patch: UpdateOrganisationInput,
  now: Date,
  otherSlugs: Iterable<string> = [],
): Organisation {
  const parsed = parseOrThrow(UpdateOrganisationInputSchema, patch, "updateOrganisation");
  const nextSlug = parsed.slug ?? org.slug;
  if (nextSlug !== org.slug && new Set(otherSlugs).has(nextSlug)) {
    parseOrThrow(z.never(), nextSlug, "updateOrganisation: slug already taken");
  }
  const candidate = toTimestamp(now);
  const updatedAt = Date.parse(candidate) >= Date.parse(org.updatedAt) ? candidate : org.updatedAt;
  return parseOrThrow(
    OrganisationSchema,
    {
      id: org.id,
      name: parsed.name ?? org.name,
      slug: nextSlug,
      createdAt: org.createdAt,
      updatedAt,
    },
    "updateOrganisation result",
  );
}

export interface OrganisationStore {
  create(input: CreateOrganisationInput, ownerUserId: string): Promise<Organisation>;
  getById(id: string): Promise<Organisation | null>;
  getBySlug(slug: string): Promise<Organisation | null>;
  listAll(): Promise<Organisation[]>;
  listForUser(userId: string): Promise<UserOrganisationMembership[]>;
  rename(id: string, patch: UpdateOrganisationInput): Promise<Organisation>;
  delete(id: string): Promise<void>;
  getMembership(orgId: string, userId: string): Promise<Membership | null>;
  addMember(orgId: string, userId: string, role: OrganisationRole): Promise<Membership>;
  updateMemberRole(orgId: string, userId: string, role: OrganisationRole): Promise<Membership>;
  removeMember(orgId: string, userId: string): Promise<void>;
  listMembers(orgId: string): Promise<Membership[]>;
}
