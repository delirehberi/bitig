import type { OrganisationStore, Organisation, Membership, CreateOrganisationInput, UserOrganisationMembership, UpdateOrganisationInput, OrganisationRole } from "./model";
import type { RuntimeDeps } from "../../runtime/ids";
import { defaultRuntimeDeps, toTimestamp } from "../../runtime/ids";
import { parseOrThrow, NotFoundError } from "../errors";
import { IdSchema } from "../schemas";
import { buildOrganisation, MembershipSchema, cloneOrganisation, applyOrganisationPatch, cloneMembership, OrganisationRoleSchema } from "./model";
import { z } from "zod";

export class InMemoryOrganisationStore implements OrganisationStore {
  readonly #orgs = new Map<string, Organisation>();
  readonly #memberships = new Map<string, Membership>();
  readonly #deps: RuntimeDeps;

  constructor(deps: RuntimeDeps = defaultRuntimeDeps) {
    this.#deps = deps;
  }

  #membershipKey(orgId: string, userId: string): string {
    return `${orgId}:${userId}`;
  }

  create(input: CreateOrganisationInput, ownerUserId: string): Promise<Organisation> {
    return new Promise((resolve) => {
      const validOwnerId = parseOrThrow(IdSchema, ownerUserId, "createOrganisation ownerUserId");
      const takenSlugs = [...this.#orgs.values()].map((o) => o.slug);
      const org = buildOrganisation(input, this.#deps, takenSlugs);
      const membership: Membership = parseOrThrow(
        MembershipSchema,
        {
          orgId: org.id,
          userId: validOwnerId,
          role: "owner",
          createdAt: org.createdAt,
        },
        "createOrganisation membership",
      );
      this.#orgs.set(org.id, org);
      this.#memberships.set(this.#membershipKey(org.id, validOwnerId), membership);
      resolve(cloneOrganisation(org));
    });
  }

  getById(id: string): Promise<Organisation | null> {
    return new Promise((resolve) => {
      const validId = parseOrThrow(IdSchema, id, "getOrganisationById");
      const org = this.#orgs.get(validId);
      resolve(org === undefined ? null : cloneOrganisation(org));
    });
  }

  getBySlug(slug: string): Promise<Organisation | null> {
    return new Promise((resolve) => {
      const normalized = slug.trim().toLowerCase();
      for (const org of this.#orgs.values()) {
        if (org.slug === normalized) {
          resolve(cloneOrganisation(org));
          return;
        }
      }
      resolve(null);
    });
  }

  listAll(): Promise<Organisation[]> {
    return new Promise((resolve) => {
      const orgs = [...this.#orgs.values()].sort(
        (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id),
      );
      resolve(orgs.map(cloneOrganisation));
    });
  }

  listForUser(userId: string): Promise<UserOrganisationMembership[]> {
    return new Promise((resolve) => {
      const validUserId = parseOrThrow(IdSchema, userId, "listOrganisationsForUser");
      const results: UserOrganisationMembership[] = [];
      for (const m of this.#memberships.values()) {
        if (m.userId !== validUserId) continue;
        const org = this.#orgs.get(m.orgId);
        if (!org) continue;
        results.push({
          organisation: cloneOrganisation(org),
          role: m.role,
          joinedAt: m.createdAt,
        });
      }
      results.sort(
        (a, b) =>
          Date.parse(a.organisation.createdAt) - Date.parse(b.organisation.createdAt) ||
          a.organisation.id.localeCompare(b.organisation.id),
      );
      resolve(results);
    });
  }

  rename(id: string, patch: UpdateOrganisationInput): Promise<Organisation> {
    return new Promise((resolve) => {
      const validId = parseOrThrow(IdSchema, id, "renameOrganisation");
      const existing = this.#orgs.get(validId);
      if (!existing) throw new NotFoundError("organisation", validId);
      const otherSlugs = [...this.#orgs.values()].filter((o) => o.id !== validId).map((o) => o.slug);
      const next = applyOrganisationPatch(existing, patch, this.#deps.clock(), otherSlugs);
      this.#orgs.set(validId, next);
      resolve(cloneOrganisation(next));
    });
  }

  delete(id: string): Promise<void> {
    return new Promise((resolve) => {
      const validId = parseOrThrow(IdSchema, id, "deleteOrganisation");
      if (!this.#orgs.has(validId)) throw new NotFoundError("organisation", validId);
      this.#orgs.delete(validId);
      for (const [key, m] of this.#memberships.entries()) {
        if (m.orgId === validId) this.#memberships.delete(key);
      }
      resolve();
    });
  }

  getMembership(orgId: string, userId: string): Promise<Membership | null> {
    return new Promise((resolve) => {
      const validOrgId = parseOrThrow(IdSchema, orgId, "getMembership orgId");
      const validUserId = parseOrThrow(IdSchema, userId, "getMembership userId");
      const m = this.#memberships.get(this.#membershipKey(validOrgId, validUserId));
      resolve(m === undefined ? null : cloneMembership(m));
    });
  }

  addMember(orgId: string, userId: string, role: OrganisationRole): Promise<Membership> {
    return new Promise((resolve) => {
      const validOrgId = parseOrThrow(IdSchema, orgId, "addMember orgId");
      const validUserId = parseOrThrow(IdSchema, userId, "addMember userId");
      const validRole = parseOrThrow(OrganisationRoleSchema, role, "addMember role");
      if (!this.#orgs.has(validOrgId)) throw new NotFoundError("organisation", validOrgId);
      const key = this.#membershipKey(validOrgId, validUserId);
      if (this.#memberships.has(key)) {
        parseOrThrow(z.never(), validUserId, "addMember: user is already a member");
      }
      const membership: Membership = parseOrThrow(
        MembershipSchema,
        {
          orgId: validOrgId,
          userId: validUserId,
          role: validRole,
          createdAt: toTimestamp(this.#deps.clock()),
        },
        "addMember result",
      );
      this.#memberships.set(key, membership);
      resolve(cloneMembership(membership));
    });
  }

  updateMemberRole(orgId: string, userId: string, role: OrganisationRole): Promise<Membership> {
    return new Promise((resolve) => {
      const validOrgId = parseOrThrow(IdSchema, orgId, "updateMemberRole orgId");
      const validUserId = parseOrThrow(IdSchema, userId, "updateMemberRole userId");
      const validRole = parseOrThrow(OrganisationRoleSchema, role, "updateMemberRole role");
      const key = this.#membershipKey(validOrgId, validUserId);
      const existing = this.#memberships.get(key);
      if (!existing) throw new NotFoundError("membership", key);
      if (existing.role === "owner" && validRole !== "owner") {
        const ownerCount = [...this.#memberships.values()].filter(
          (m) => m.orgId === validOrgId && m.role === "owner",
        ).length;
        if (ownerCount <= 1) {
          parseOrThrow(
            z.never(),
            validRole,
            "updateMemberRole: organisation must have at least one owner",
          );
        }
      }
      const next: Membership = { ...existing, role: validRole };
      this.#memberships.set(key, next);
      resolve(cloneMembership(next));
    });
  }

  removeMember(orgId: string, userId: string): Promise<void> {
    return new Promise((resolve) => {
      const validOrgId = parseOrThrow(IdSchema, orgId, "removeMember orgId");
      const validUserId = parseOrThrow(IdSchema, userId, "removeMember userId");
      const key = this.#membershipKey(validOrgId, validUserId);
      const existing = this.#memberships.get(key);
      if (!existing) throw new NotFoundError("membership", key);
      if (existing.role === "owner") {
        const ownerCount = [...this.#memberships.values()].filter(
          (m) => m.orgId === validOrgId && m.role === "owner",
        ).length;
        if (ownerCount <= 1) {
          parseOrThrow(
            z.never(),
            validUserId,
            "removeMember: organisation must have at least one owner",
          );
        }
      }
      this.#memberships.delete(key);
      resolve();
    });
  }

  listMembers(orgId: string): Promise<Membership[]> {
    return new Promise((resolve) => {
      const validOrgId = parseOrThrow(IdSchema, orgId, "listMembers orgId");
      if (!this.#orgs.has(validOrgId)) throw new NotFoundError("organisation", validOrgId);
      const members = [...this.#memberships.values()]
        .filter((m) => m.orgId === validOrgId)
        .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.userId.localeCompare(b.userId));
      resolve(members.map(cloneMembership));
    });
  }
}
