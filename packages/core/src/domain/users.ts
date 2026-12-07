import { z } from "zod";
import { parseOrThrow, NotFoundError } from "./errors";
import { IdSchema, TimestampSchema } from "./schemas";
import { defaultRuntimeDeps, toTimestamp, type RuntimeDeps } from "../runtime/ids";

const PLATFORM_ROLES = ["admin", "user"] as const;
export const PlatformRoleSchema = z.enum(PLATFORM_ROLES);
export type PlatformRole = z.output<typeof PlatformRoleSchema>;
export const DEFAULT_PLATFORM_ROLE: PlatformRole = "user";

const USER_STATUSES = ["active", "disabled"] as const;
export const UserStatusSchema = z.enum(USER_STATUSES);
export type UserStatus = z.output<typeof UserStatusSchema>;
export const DEFAULT_USER_STATUS: UserStatus = "active";

const USERNAME_MIN = 2;
const USERNAME_MAX = 40;
const USERNAME_PATTERN = /^[a-z0-9](?:[a-z0-9_-]{0,38}[a-z0-9])?$/;
export const DISPLAY_NAME_MAX = 120;
const EMAIL_MAX = 320;
const AVATAR_URL_MAX = 2048;
const NIP05_MAX = 320;
/** NIP-05 identifier `<local-part>@<domain>`; the local part is limited to a-z0-9-_. per the NIP. */
const NIP05_PATTERN =
  /^[a-z0-9._-]+@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export const EmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(EMAIL_MAX)
  .pipe(z.email());

export const UsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(USERNAME_MIN)
  .max(USERNAME_MAX)
  .regex(
    USERNAME_PATTERN,
    "Username must be 2-40 lowercase letters, digits, hyphens or underscores, and start and end with a letter or digit",
  );

export const DisplayNameSchema = z.string().trim().min(1).max(DISPLAY_NAME_MAX);

export const AvatarUrlSchema = z.url({ protocol: /^https?$/ }).max(AVATAR_URL_MAX);

export const Nip05Schema = z
  .string()
  .trim()
  .toLowerCase()
  .max(NIP05_MAX)
  .regex(NIP05_PATTERN, "NIP-05 identifier must look like name@example.com");

const UserSchema = z.strictObject({
  id: IdSchema,
  email: EmailSchema,
  username: UsernameSchema,
  displayName: DisplayNameSchema,
  avatarUrl: AvatarUrlSchema.exactOptional(),
  nip05: Nip05Schema.exactOptional(),
  platformRole: PlatformRoleSchema,
  status: UserStatusSchema,
  emailVerifiedAt: TimestampSchema.exactOptional(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
  lastLoginAt: TimestampSchema.exactOptional(),
});

export type User = z.output<typeof UserSchema>;

const CreateUserInputSchema = z.strictObject({
  id: IdSchema.optional(),
  email: EmailSchema,
  username: UsernameSchema,
  displayName: DisplayNameSchema,
  avatarUrl: AvatarUrlSchema.optional(),
  nip05: Nip05Schema.optional(),
  platformRole: PlatformRoleSchema.default(DEFAULT_PLATFORM_ROLE),
  status: UserStatusSchema.default(DEFAULT_USER_STATUS),
  emailVerifiedAt: TimestampSchema.optional(),
  lastLoginAt: TimestampSchema.optional(),
});

export type CreateUserInput = z.input<typeof CreateUserInputSchema>;

const UpdateUserInputSchema = z
  .strictObject({
    email: EmailSchema.optional(),
    username: UsernameSchema.optional(),
    displayName: DisplayNameSchema.optional(),
    avatarUrl: AvatarUrlSchema.nullable().optional(),
    nip05: Nip05Schema.nullable().optional(),
    platformRole: PlatformRoleSchema.optional(),
    status: UserStatusSchema.optional(),
    emailVerifiedAt: TimestampSchema.nullable().optional(),
    lastLoginAt: TimestampSchema.nullable().optional(),
  })
  .refine((patch) => Object.values(patch).some((v) => v !== undefined), {
    message: "Patch must contain at least one field",
  });

export type UpdateUserInput = z.input<typeof UpdateUserInputSchema>;

export interface UserListFilter {
  readonly search?: string | undefined;
  readonly platformRole?: PlatformRole | undefined;
  readonly status?: UserStatus | undefined;
  readonly limit?: number | undefined;
  readonly offset?: number | undefined;
}

export interface UserStore {
  create(input: CreateUserInput): Promise<User>;
  getById(id: string): Promise<User | null>;
  getByEmail(email: string): Promise<User | null>;
  getByUsername(username: string): Promise<User | null>;
  list(filter?: UserListFilter): Promise<User[]>;
  update(id: string, patch: UpdateUserInput): Promise<User>;
  delete(id: string): Promise<void>;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function cloneUser(user: User): User {
  return { ...user };
}

export function buildUser(input: CreateUserInput, deps: RuntimeDeps = defaultRuntimeDeps): User {
  const parsed = parseOrThrow(CreateUserInputSchema, input, "createUser");
  const now = toTimestamp(deps.clock());
  const user: User = {
    id: parsed.id ?? deps.generateId(),
    email: parsed.email,
    username: parsed.username,
    displayName: parsed.displayName,
    platformRole: parsed.platformRole,
    status: parsed.status,
    createdAt: now,
    updatedAt: now,
  };
  if (parsed.avatarUrl !== undefined) user.avatarUrl = parsed.avatarUrl;
  if (parsed.nip05 !== undefined) user.nip05 = parsed.nip05;
  if (parsed.emailVerifiedAt !== undefined) user.emailVerifiedAt = parsed.emailVerifiedAt;
  if (parsed.lastLoginAt !== undefined) user.lastLoginAt = parsed.lastLoginAt;
  return parseOrThrow(UserSchema, user, "createUser result");
}

function clearableUserField(value: string | null | undefined, current: string | undefined): string | undefined {
  return value === undefined ? current : value ?? undefined;
}

function patchedUserIdentity(user: User, patch: UpdateUserInput): Pick<User, "email" | "username" | "displayName" | "platformRole" | "status"> {
  return {
    email: patch.email ?? user.email,
    username: patch.username ?? user.username,
    displayName: patch.displayName ?? user.displayName,
    platformRole: patch.platformRole ?? user.platformRole,
    status: patch.status ?? user.status,
  };
}

function checkLastAdmin(user: User, patch: UpdateUserInput, users: readonly User[]): void {
  if (user.platformRole !== "admin") return;
  const demoting = patch.platformRole !== undefined && patch.platformRole !== "admin";
  const disabling = patch.status === "disabled" && user.status === "active";
  if (!demoting && !disabling) return;
  const adminCount = users.filter((candidate) => candidate.platformRole === "admin" && candidate.status === "active").length;
  if (adminCount > 1) return;
  if (demoting) parseOrThrow(z.never(), patch.platformRole, "updateUser: cannot demote the last platform admin");
  if (disabling) parseOrThrow(z.never(), patch.status, "updateUser: cannot disable the last platform admin");
}

export function applyUserPatch(user: User, patch: UpdateUserInput, now: Date): User {
  const parsed = parseOrThrow(UpdateUserInputSchema, patch, "updateUser");
  const candidate = toTimestamp(now);
  const updatedAt = Date.parse(candidate) >= Date.parse(user.updatedAt) ? candidate : user.updatedAt;
  const avatarUrl = clearableUserField(parsed.avatarUrl, user.avatarUrl);
  const nip05 = clearableUserField(parsed.nip05, user.nip05);
  const emailVerifiedAt = clearableUserField(parsed.emailVerifiedAt, user.emailVerifiedAt);
  const lastLoginAt = clearableUserField(parsed.lastLoginAt, user.lastLoginAt);

  const next: User = {
    id: user.id,
    ...patchedUserIdentity(user, parsed),
    createdAt: user.createdAt,
    updatedAt,
  };
  if (avatarUrl !== undefined) next.avatarUrl = avatarUrl;
  if (nip05 !== undefined) next.nip05 = nip05;
  if (emailVerifiedAt !== undefined) next.emailVerifiedAt = emailVerifiedAt;
  if (lastLoginAt !== undefined) next.lastLoginAt = lastLoginAt;
  return parseOrThrow(UserSchema, next, "updateUser result");
}

export function compareUsers(a: User, b: User): number {
  if (a.createdAt !== b.createdAt) return Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

function matchesUserSearch(user: User, search: string | undefined): boolean {
  const query = search?.trim().toLowerCase();
  if (!query) return true;
  return [user.email, user.username, user.displayName].some((value) => value.toLowerCase().includes(query));
}

/** Whether a user passes `UserStore.list` filtering; shared by every user store. */
export function matchesUserFilter(user: User, filter: UserListFilter | undefined): boolean {
  if (filter?.platformRole !== undefined && user.platformRole !== filter.platformRole) return false;
  if (filter?.status !== undefined && user.status !== filter.status) return false;
  return matchesUserSearch(user, filter?.search);
}

export class InMemoryUserStore implements UserStore {
  readonly #users = new Map<string, User>();
  readonly #deps: RuntimeDeps;

  constructor(deps: RuntimeDeps = defaultRuntimeDeps) {
    this.#deps = deps;
  }

  create(input: CreateUserInput): Promise<User> {
    return new Promise((resolve) => {
      const user = buildUser(input, this.#deps);
      for (const existing of this.#users.values()) {
        if (existing.email === user.email) {
          parseOrThrow(
            z.never(),
            user.email,
            "createUser: email already taken",
          );
        }
        if (existing.username === user.username) {
          parseOrThrow(
            z.never(),
            user.username,
            "createUser: username already taken",
          );
        }
      }
      this.#users.set(user.id, user);
      resolve(cloneUser(user));
    });
  }

  getById(id: string): Promise<User | null> {
    return new Promise((resolve) => {
      const validId = parseOrThrow(IdSchema, id, "getUserById");
      const user = this.#users.get(validId);
      resolve(user === undefined ? null : cloneUser(user));
    });
  }

  getByEmail(email: string): Promise<User | null> {
    return new Promise((resolve) => {
      const normalized = email.trim().toLowerCase();
      for (const user of this.#users.values()) {
        if (user.email === normalized) {
          resolve(cloneUser(user));
          return;
        }
      }
      resolve(null);
    });
  }

  getByUsername(username: string): Promise<User | null> {
    return new Promise((resolve) => {
      const normalized = username.trim().toLowerCase();
      for (const user of this.#users.values()) {
        if (user.username === normalized) {
          resolve(cloneUser(user));
          return;
        }
      }
      resolve(null);
    });
  }

  list(filter?: UserListFilter): Promise<User[]> {
    return new Promise((resolve) => {
      const users = [...this.#users.values()]
        .sort(compareUsers)
        .filter((user) => matchesUserFilter(user, filter));
      const offset = filter?.offset ?? 0;
      const limit = filter?.limit;
      const sliced = limit !== undefined ? users.slice(offset, offset + limit) : users.slice(offset);
      resolve(sliced.map(cloneUser));
    });
  }

  update(id: string, patch: UpdateUserInput): Promise<User> {
    return new Promise((resolve) => {
      const validId = parseOrThrow(IdSchema, id, "updateUser");
      const existing = this.#users.get(validId);
      if (!existing) throw new NotFoundError("user", validId);
      checkLastAdmin(existing, patch, [...this.#users.values()]);
      const next = applyUserPatch(existing, patch, this.#deps.clock());
      for (const other of this.#users.values()) {
        if (other.id === validId) continue;
        if (other.email === next.email) {
          parseOrThrow(z.never(), next.email, "updateUser: email already taken");
        }
        if (other.username === next.username) {
          parseOrThrow(z.never(), next.username, "updateUser: username already taken");
        }
      }
      this.#users.set(validId, next);
      resolve(cloneUser(next));
    });
  }

  delete(id: string): Promise<void> {
    return new Promise((resolve) => {
      const validId = parseOrThrow(IdSchema, id, "deleteUser");
      const existing = this.#users.get(validId);
      if (!existing) throw new NotFoundError("user", validId);
      if (existing.platformRole === "admin" && existing.status === "active") {
        const adminCount = [...this.#users.values()].filter((u) => u.platformRole === "admin" && u.status === "active").length;
        if (adminCount <= 1) {
          parseOrThrow(z.never(), validId, "deleteUser: cannot delete the last platform admin");
        }
      }
      this.#users.delete(validId);
      resolve();
    });
  }
}
