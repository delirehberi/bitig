import { eq } from "drizzle-orm";
import { orgAiRouterSettings, type OrgAiRouterSettingsRecord } from "../schema";
import type { T3StoreScope } from "./scope";
import { nonEmptyTrimmed, orNull } from "./values";
import {
  type AiRouterApiStyle,
  AiRouterApiStyleSchema,
  type OrgAiRouterSettings,
  OrgAiRouterSettingsSchema,
  parseOrThrow,
  toTimestamp,
  ValidationError,
} from "@bitig/core";

export interface SaveOrgAiRouterSettingsInput {
  baseUrl: string;
  model: string;
  apiStyle?: AiRouterApiStyle | undefined;
  encryptedApiToken?: string | null | undefined;
  tokenIv?: string | null | undefined;
  tokenLast4?: string | null | undefined;
  clearToken?: boolean | undefined;
  enabled?: boolean | undefined;
  updatedBy?: string | null | undefined;
  now?: number | undefined;
}

export function toOrgAiRouterSettings(row: OrgAiRouterSettingsRecord): OrgAiRouterSettings {
  const hasToken = Boolean(row.encryptedApiToken && row.tokenIv);
  return OrgAiRouterSettingsSchema.parse({
    orgId: row.orgId,
    baseUrl: row.baseUrl,
    model: row.model,
    apiStyle: row.apiStyle,
    hasToken,
    ...(hasToken && row.tokenLast4 ? { tokenLast4: row.tokenLast4 } : {}),
    enabled: row.enabled,
    ...(row.updatedBy ? { updatedBy: row.updatedBy } : {}),
    updatedAt: toTimestamp(new Date(row.updatedAt)),
  });
}

type RouterTokenColumns = Pick<OrgAiRouterSettingsRecord, "encryptedApiToken" | "tokenIv" | "tokenLast4">;

const TOKEN_LAST_CHARS = 4;

function throwRouterSettingsIssue(path: "baseUrl" | "model" | "tokenIv", message: string): never {
  throw new ValidationError("aiRouterSettings", [{ code: "custom", path: [path], message }]);
}

/** The token columns to save: cleared, replaced, or kept when the input has no token. */
function nextTokenColumns(
  input: SaveOrgAiRouterSettingsInput,
  existing: OrgAiRouterSettingsRecord | undefined,
): RouterTokenColumns {
  if (input.clearToken === true || input.encryptedApiToken === null) {
    return { encryptedApiToken: null, tokenIv: null, tokenLast4: null };
  }
  if (input.encryptedApiToken === undefined) {
    return {
      encryptedApiToken: orNull(existing?.encryptedApiToken),
      tokenIv: orNull(existing?.tokenIv),
      tokenLast4: orNull(existing?.tokenLast4),
    };
  }
  if (!input.tokenIv) {
    throwRouterSettingsIssue("tokenIv", "tokenIv is required when setting encryptedApiToken");
  }
  return {
    encryptedApiToken: input.encryptedApiToken,
    tokenIv: input.tokenIv,
    tokenLast4: nonEmptyTrimmed(input.tokenLast4)?.slice(-TOKEN_LAST_CHARS) ?? null,
  };
}

/** The organisation's AI router settings (#BIT-185, #BIT-187). */
export class AiRouterSettingsStore {
  constructor(
    private readonly scope: T3StoreScope,
  ) {}

  async getAiRouterSettingsRecord(): Promise<OrgAiRouterSettingsRecord | undefined> {
    const rows = await this.scope.db
      .select()
      .from(orgAiRouterSettings)
      .where(eq(orgAiRouterSettings.orgId, this.scope.orgId))
      .limit(1);
    return rows[0];
  }

  async getAiRouterSettings(): Promise<OrgAiRouterSettings | undefined> {
    const row = await this.getAiRouterSettingsRecord();
    return row ? toOrgAiRouterSettings(row) : undefined;
  }

  async saveAiRouterSettings(input: SaveOrgAiRouterSettingsInput): Promise<OrgAiRouterSettings> {
    const now = input.now ?? Date.now();
    const baseUrl = input.baseUrl.trim();
    const model = input.model.trim();
    if (!baseUrl) throwRouterSettingsIssue("baseUrl", "baseUrl is required");
    if (!model) throwRouterSettingsIssue("model", "model is required");
    const apiStyle = parseOrThrow(
      AiRouterApiStyleSchema,
      input.apiStyle ?? "cloudflare-run",
      "saveAiRouterSettings apiStyle",
    );

    const existing = await this.getAiRouterSettingsRecord();
    const columns = {
      baseUrl,
      model,
      apiStyle,
      ...nextTokenColumns(input, existing),
      enabled: input.enabled ?? existing?.enabled ?? false,
      updatedBy: input.updatedBy === undefined ? orNull(existing?.updatedBy) : nonEmptyTrimmed(input.updatedBy),
      updatedAt: now,
    };
    await this.scope.ensureOrganisation(now);

    const record: OrgAiRouterSettingsRecord = { orgId: this.scope.orgId, ...columns };
    await this.scope.db
      .insert(orgAiRouterSettings)
      .values(record)
      .onConflictDoUpdate({ target: orgAiRouterSettings.orgId, set: columns });
    return toOrgAiRouterSettings(record);
  }

  async deleteAiRouterSettings(): Promise<boolean> {
    const deleted = await this.scope.db
      .delete(orgAiRouterSettings)
      .where(eq(orgAiRouterSettings.orgId, this.scope.orgId))
      .returning({ orgId: orgAiRouterSettings.orgId });
    return deleted.length > 0;
  }
}
