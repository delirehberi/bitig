import { hasMinimumOrgRole, type OperationOptions, type OrganisationRole, type User } from "@bitig/core";
import { ForbiddenRoleError } from "./errors";

export function assertMinRole(actual: OrganisationRole | undefined, min: OrganisationRole): void {
  if (!actual || !hasMinimumOrgRole(actual, min)) {
    throw new ForbiddenRoleError(`Forbidden: ${min} role required`);
  }
}

export interface StorageGuardOptions {
  readonly user?: User | undefined;
  readonly orgRole?: OrganisationRole | undefined;
  readonly strictHumanAttribution?: boolean | undefined;
  readonly isMcp?: boolean | undefined;
  readonly beforeDeleteProject?: ((projectId: string) => Promise<void>) | undefined;
}

export function applyUserOpts(
  opts: OperationOptions | undefined,
  guard: StorageGuardOptions,
): OperationOptions | undefined {
  const { user, strictHumanAttribution, isMcp } = guard;
  if (!user) return opts;
  if (!strictHumanAttribution && !isMcp) return opts;
  return {
    ...opts,
    actor: strictHumanAttribution ? user.displayName : (opts?.actor ?? user.displayName),
    userId: user.id,
    ...(user.avatarUrl !== undefined ? { userAvatarUrl: user.avatarUrl } : {}),
  };
}
