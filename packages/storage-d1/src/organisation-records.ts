import type { Membership, Organisation } from "@bitig/core";
import type {
  InsertMembershipRecord,
  InsertOrganisationRecord,
  MembershipRecord,
  OrganisationRecord,
} from "./schema";

export function recordToOrganisation(row: OrganisationRecord): Organisation {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

export function organisationToRecord(org: Organisation): InsertOrganisationRecord {
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    createdAt: Date.parse(org.createdAt),
    updatedAt: Date.parse(org.updatedAt),
    deletedAt: null,
  };
}

export function recordToMembership(row: MembershipRecord): Membership {
  return {
    orgId: row.orgId,
    userId: row.userId,
    role: row.role,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

export function membershipToRecord(membership: Membership): InsertMembershipRecord {
  return {
    orgId: membership.orgId,
    userId: membership.userId,
    role: membership.role,
    createdAt: Date.parse(membership.createdAt),
  };
}
