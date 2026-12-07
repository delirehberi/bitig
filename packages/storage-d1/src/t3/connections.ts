import { and, asc, eq, lt, or } from "drizzle-orm";
import { type T3ConnectionRecord, t3Connections, type T3OauthStateRecord, t3OauthStates } from "../schema";
import type { T3StoreScope } from "./scope";
import { nonEmptyTrimmed } from "./values";
import {
  DEFAULT_ORGANISATION_ID,
  defaultIdGenerator,
  defaultT3HostProjectsRoot,
  normalizeHostFolderPath,
  type T3HostKind,
  ValidationError,
} from "@bitig/core";

const DEFAULT_CONNECTION_ID = "default";

export interface SaveT3ConnectionInput {
  id?: string | undefined;
  orgId?: string | undefined;
  label?: string | null | undefined;
  kind?: T3HostKind | undefined;
  projectsRoot?: string | undefined;
  mcpUrl: string;
  issuer: string;
  clientId: string;
  encryptedAccessToken: string;
  tokenIv: string;
  scope: string;
  expiresAt: number;
  now?: number;
}

export interface UpdateT3ConnectionInput {
  label?: string | null | undefined;
  kind?: T3HostKind | undefined;
  projectsRoot?: string | undefined;
  now?: number | undefined;
}

export interface SaveT3OauthStateInput {
  state: string;
  orgId?: string | undefined;
  hostId?: string | null | undefined;
  label?: string | null | undefined;
  kind?: T3HostKind | undefined;
  projectsRoot?: string | undefined;
  mcpUrl: string;
  issuer: string;
  tokenEndpoint: string;
  clientId: string;
  codeVerifier: string;
  redirectUri: string;
  createdAt: number;
  expiresAt: number;
}

/** `undefined` keeps the stored label; a blank label clears it. */
function nextLabel(label: string | null | undefined, stored: string | null | undefined): string | null {
  return label === undefined ? (stored ?? null) : nonEmptyTrimmed(label);
}

/** Changing a host's kind on save drops the folder stored for the old kind. */
function savedHostFolder(
  input: SaveT3ConnectionInput,
  existing: T3ConnectionRecord | undefined,
): Pick<T3ConnectionRecord, "kind" | "projectsRoot"> {
  const kind = input.kind ?? existing?.kind ?? "user";
  const storedRoot = kind === existing?.kind ? existing.projectsRoot : undefined;
  return {
    kind,
    projectsRoot: normalizeHostFolderPath(input.projectsRoot ?? storedRoot ?? defaultT3HostProjectsRoot(kind)),
  };
}

/** A changed kind moves the folder to that kind's default, unless a custom folder is stored. */
function patchedProjectsRoot(patch: UpdateT3ConnectionInput, existing: T3ConnectionRecord, kind: T3HostKind): string {
  if (patch.projectsRoot !== undefined) return normalizeHostFolderPath(patch.projectsRoot);
  const usesDefault = existing.projectsRoot === defaultT3HostProjectsRoot(existing.kind);
  return kind !== existing.kind && usesDefault ? defaultT3HostProjectsRoot(kind) : existing.projectsRoot;
}

/** T3 host connections of one organisation, and the OAuth states of hosts being connected. */
export class T3ConnectionStore {
  constructor(private readonly scope: T3StoreScope) {}

  async listConnections(): Promise<T3ConnectionRecord[]> {
    return await this.scope.db
      .select()
      .from(t3Connections)
      .where(eq(t3Connections.orgId, this.scope.orgId))
      .orderBy(asc(t3Connections.connectedAt), asc(t3Connections.id));
  }

  async getConnection(hostId?: string): Promise<T3ConnectionRecord | undefined> {
    if (hostId !== undefined) {
      const rows = await this.scope.db
        .select()
        .from(t3Connections)
        .where(and(eq(t3Connections.orgId, this.scope.orgId), eq(t3Connections.id, hostId)))
        .limit(1);
      return rows[0];
    }
    const rows = await this.scope.db
      .select()
      .from(t3Connections)
      .where(eq(t3Connections.orgId, this.scope.orgId))
      .orderBy(asc(t3Connections.connectedAt), asc(t3Connections.id))
      .limit(2);
    if (rows.length > 1) {
      throw new ValidationError("t3Host", [
        {
          code: "custom",
          path: ["hostId"],
          message: "Select a host explicitly; this organisation has multiple T3 hosts.",
        },
      ]);
    }
    return rows[0];
  }

  /** The stored host for a save: the one named by `input.id`, else the one with the same MCP URL. */
  private async findSavedConnection(
    input: SaveT3ConnectionInput,
    orgId: string,
  ): Promise<T3ConnectionRecord | undefined> {
    if (input.id) {
      const byId = await this.scope.db.select().from(t3Connections).where(eq(t3Connections.id, input.id)).limit(1);
      const found = byId[0];
      if (found && found.orgId !== orgId) {
        throw new Error(`T3 host ${input.id} belongs to another organisation`);
      }
      if (found) return found;
    }
    const byUrl = await this.scope.db
      .select()
      .from(t3Connections)
      .where(and(eq(t3Connections.orgId, orgId), eq(t3Connections.mcpUrl, input.mcpUrl)))
      .limit(1);
    return byUrl[0];
  }

  /** The requested ID, or a new one; the default organisation's first host gets the fixed `default` ID. */
  private async newConnectionId(requestedId: string | undefined, orgId: string): Promise<string> {
    if (requestedId) return requestedId;
    if (orgId !== DEFAULT_ORGANISATION_ID) return defaultIdGenerator();
    const defaultRow = await this.scope.db
      .select({ id: t3Connections.id })
      .from(t3Connections)
      .where(eq(t3Connections.id, DEFAULT_CONNECTION_ID))
      .limit(1);
    return defaultRow.length === 0 ? DEFAULT_CONNECTION_ID : defaultIdGenerator();
  }

  async saveConnection(input: SaveT3ConnectionInput): Promise<T3ConnectionRecord> {
    const now = input.now ?? Date.now();
    const orgId = input.orgId ?? this.scope.orgId;
    const existing = await this.findSavedConnection(input, orgId);
    const id = existing?.id ?? (await this.newConnectionId(input.id, orgId));

    const columns = {
      orgId,
      label: nextLabel(input.label, existing?.label),
      ...savedHostFolder(input, existing),
      mcpUrl: input.mcpUrl,
      issuer: input.issuer,
      clientId: input.clientId,
      encryptedAccessToken: input.encryptedAccessToken,
      tokenIv: input.tokenIv,
      scope: input.scope,
      expiresAt: input.expiresAt,
      connectedAt: existing?.connectedAt ?? now,
      updatedAt: now,
    };
    // Re-connecting a host keeps its run cap; the upsert below does not overwrite it.
    const record: T3ConnectionRecord = { id, ...columns, maxParallelRuns: existing?.maxParallelRuns ?? null };
    await this.scope.db
      .insert(t3Connections)
      .values(record)
      .onConflictDoUpdate({ target: t3Connections.id, set: columns });
    return record;
  }

  async updateConnection(hostId: string, patch: UpdateT3ConnectionInput): Promise<T3ConnectionRecord | undefined> {
    const existing = await this.getConnection(hostId);
    if (!existing) {
      return undefined;
    }
    const kind = patch.kind ?? existing.kind;
    const rows = await this.scope.db
      .update(t3Connections)
      .set({
        label: nextLabel(patch.label, existing.label),
        kind,
        projectsRoot: patchedProjectsRoot(patch, existing, kind),
        updatedAt: patch.now ?? Date.now(),
      })
      .where(and(eq(t3Connections.orgId, this.scope.orgId), eq(t3Connections.id, hostId)))
      .returning();
    return rows[0];
  }

  async deleteConnection(hostId?: string): Promise<boolean> {
    const connection = await this.getConnection(hostId);
    if (!connection) return false;
    const whereClause = and(eq(t3Connections.orgId, this.scope.orgId), eq(t3Connections.id, connection.id));
    await this.scope.db
      .delete(t3OauthStates)
      .where(
        and(
          eq(t3OauthStates.orgId, this.scope.orgId),
          or(eq(t3OauthStates.hostId, connection.id), eq(t3OauthStates.mcpUrl, connection.mcpUrl)),
        ),
      );
    const deleted = await this.scope.db.delete(t3Connections).where(whereClause).returning({ id: t3Connections.id });
    return deleted.length > 0;
  }

  async saveOauthState(input: SaveT3OauthStateInput): Promise<void> {
    const kind: T3HostKind = input.kind ?? "user";
    await this.scope.db.delete(t3OauthStates).where(lt(t3OauthStates.expiresAt, input.createdAt));
    await this.scope.db.insert(t3OauthStates).values({
      state: input.state,
      orgId: input.orgId ?? this.scope.orgId,
      hostId: input.hostId ?? null,
      label: nonEmptyTrimmed(input.label),
      kind,
      projectsRoot: normalizeHostFolderPath(input.projectsRoot ?? defaultT3HostProjectsRoot(kind)),
      mcpUrl: input.mcpUrl,
      issuer: input.issuer,
      tokenEndpoint: input.tokenEndpoint,
      clientId: input.clientId,
      codeVerifier: input.codeVerifier,
      redirectUri: input.redirectUri,
      createdAt: input.createdAt,
      expiresAt: input.expiresAt,
    });
  }

  async consumeOauthState(state: string, now = Date.now()): Promise<T3OauthStateRecord | undefined> {
    const rows = await this.scope.db.select().from(t3OauthStates).where(eq(t3OauthStates.state, state)).limit(1);
    const record = rows[0];
    if (!record) {
      return undefined;
    }
    await this.scope.db.delete(t3OauthStates).where(eq(t3OauthStates.state, state));
    if (record.expiresAt <= now) {
      return undefined;
    }
    return record;
  }
}
