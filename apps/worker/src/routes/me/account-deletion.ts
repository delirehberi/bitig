import { ValidationError } from "@bitig/core";
import { D1OrganisationStore, D1UserStore } from "@bitig/storage-d1";
import { disconnectRealtimeUser } from "../../realtime";

export class SoleOwnerConflictError extends Error {
  readonly orgId: string;
  readonly orgName: string;

  constructor(orgId: string, orgName: string) {
    super(`Transfer ownership of "${orgName}" before deleting this account`);
    this.name = "SoleOwnerConflictError";
    this.orgId = orgId;
    this.orgName = orgName;
  }
}

interface OrganisationPlan {
  readonly orgId: string;
  readonly soleMember: boolean;
}

/** What happens to each organisation; refuses when the user is the only owner of a shared one. */
async function planOrganisations(orgStore: D1OrganisationStore, userId: string): Promise<OrganisationPlan[]> {
  const plans: OrganisationPlan[] = [];
  for (const m of await orgStore.listForUser(userId)) {
    const members = await orgStore.listMembers(m.organisation.id);
    const owners = members.filter((mem) => mem.role === "owner");
    if (m.role === "owner" && owners.length <= 1 && members.length > 1) {
      throw new SoleOwnerConflictError(m.organisation.id, m.organisation.name);
    }
    plans.push({
      orgId: m.organisation.id,
      soleMember: members.length === 1 && members[0]?.userId === userId,
    });
  }
  return plans;
}

async function assertNotLastAdmin(userStore: D1UserStore, userId: string): Promise<void> {
  const allAdmins = await userStore.list({ platformRole: "admin", status: "active" });
  if (allAdmins.some((a) => a.id !== userId)) return;
  throw new ValidationError("deleteUser", [
    {
      code: "custom",
      path: ["id"],
      message: "cannot delete the last platform admin",
      input: userId,
    },
  ]);
}

export async function deleteUserAccount(env: Env, userId: string): Promise<void> {
  const orgStore = new D1OrganisationStore(env.DB);
  const userStore = new D1UserStore(env.DB);
  const orgPlans = await planOrganisations(orgStore, userId);

  // Validate last-admin constraint before deleting sole-member organisations
  const targetUser = await userStore.getById(userId);
  if (!targetUser) {
    return;
  }
  if (targetUser.platformRole === "admin" && targetUser.status === "active") {
    await assertNotLastAdmin(userStore, userId);
  }

  for (const plan of orgPlans) {
    await disconnectRealtimeUser(env, plan.orgId, userId);
    if (plan.soleMember) {
      await orgStore.delete(plan.orgId);
    } else {
      await orgStore.removeMember(plan.orgId, userId);
    }
  }

  await userStore.delete(userId);
}
