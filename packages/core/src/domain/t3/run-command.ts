import {
  type T3RuntimeMode,
  T3RuntimeModeSchema,
  type T3WorkspaceStrategy,
  T3WorkspaceStrategySchema,
} from "./launch-modes";

export interface ParsedT3RunCommand {
  readonly workspaceStrategy?: T3WorkspaceStrategy | undefined;
  readonly providerInstanceId?: string | undefined;
  readonly model?: string | undefined;
  readonly level?: string | undefined;
  readonly runtimeMode?: T3RuntimeMode | undefined;
  readonly note?: string | undefined;
}

type RunCommandFields = Omit<ParsedT3RunCommand, "note">;

const T3_RUN_COMMAND_MAX_FIELD = 200;
const T3_RUN_COMMAND_LEVEL_MAX = 64;
const PROVIDER_MODEL_SEPARATOR = "::";

const RUN_COMMAND_FIELD_KEYS = ["workspaceStrategy", "providerInstanceId", "model", "level", "runtimeMode"] as const;

function parseWorkspaceField(value: string): RunCommandFields | null {
  const parsed = T3WorkspaceStrategySchema.safeParse(value.toLowerCase());
  return parsed.success ? { workspaceStrategy: parsed.data } : null;
}

function parseRuntimeModeField(value: string): RunCommandFields | null {
  const parsed = T3RuntimeModeSchema.safeParse(value.toLowerCase());
  return parsed.success ? { runtimeMode: parsed.data } : null;
}

function parseProviderField(value: string): RunCommandFields | null {
  return value.length > T3_RUN_COMMAND_MAX_FIELD ? null : { providerInstanceId: value };
}

function parseLevelField(value: string): RunCommandFields | null {
  const level = value.toLowerCase();
  return level.length > T3_RUN_COMMAND_LEVEL_MAX ? null : { level };
}

function isRunCommandName(value: string): boolean {
  return value.length > 0 && value.length <= T3_RUN_COMMAND_MAX_FIELD;
}

/** `model=<model>` or `model=<provider>::<model>`. */
function parseModelField(value: string): RunCommandFields | null {
  if (value.length > T3_RUN_COMMAND_MAX_FIELD * 2 + PROVIDER_MODEL_SEPARATOR.length) return null;
  if (!value.includes(PROVIDER_MODEL_SEPARATOR)) {
    return isRunCommandName(value) ? { model: value } : null;
  }
  const [rawProvider = "", rawModel = "", ...extra] = value.split(PROVIDER_MODEL_SEPARATOR);
  const providerInstanceId = rawProvider.trim();
  const model = rawModel.trim();
  if (extra.length > 0 || !isRunCommandName(providerInstanceId) || !isRunCommandName(model)) return null;
  return { providerInstanceId, model };
}

const RUN_COMMAND_FIELD_PARSERS: ReadonlyMap<string, (value: string) => RunCommandFields | null> = new Map([
  ["workspace", parseWorkspaceField],
  ["workspacestrategy", parseWorkspaceField],
  ["model", parseModelField],
  ["provider", parseProviderField],
  ["providerinstanceid", parseProviderField],
  ["level", parseLevelField],
  ["scope", parseRuntimeModeField],
  ["mode", parseRuntimeModeField],
  ["runtimemode", parseRuntimeModeField],
  ["permissions", parseRuntimeModeField],
]);

function parseRunCommandToken(rawToken: string): RunCommandFields | null {
  const token = rawToken.replace(/^--/u, "");
  const eqIndex = token.indexOf("=");
  if (eqIndex < 0) {
    return parseWorkspaceField(token) ?? parseRuntimeModeField(token);
  }
  const key = token.slice(0, eqIndex).trim().toLowerCase();
  const value = token.slice(eqIndex + 1).trim();
  if (!value) return null;
  return RUN_COMMAND_FIELD_PARSERS.get(key)?.(value) ?? null;
}

/** Adds a token's fields, or returns `null` when it contradicts an earlier token. */
function mergeRunCommandFields(current: RunCommandFields, next: RunCommandFields): RunCommandFields | null {
  const conflicts = RUN_COMMAND_FIELD_KEYS.some((key) => current[key] && next[key] && current[key] !== next[key]);
  return conflicts ? null : { ...current, ...next };
}

/**
 * Parses an explicit `/t3 run` human comment command (#BIT-166), e.g.:
 * - `/t3 run`
 * - `/t3 run model=claude-opus-4-7 worktree`
 * - `/t3 run level=cheap worktree`
 * - `/t3 run model=prov-claude::claude-opus-4-7 root scope=approval-required`
 * - `/t3 run provider=prov-codex model=gpt-6-sol mode=auto-accept-edits`
 *
 * Only matches when the comment's first non-empty line starts with `/t3 run`. Returns `null`
 * for ordinary comments or when any token on the `/t3 run` line is unrecognized or invalid.
 */
export function parseT3RunCommentCommand(body: string): ParsedT3RunCommand | null {
  const [firstLine = "", ...noteLines] = body.trim().split(/\r?\n/u);
  const match = /^\/t3\s+run(?:\s+(.*))?$/iu.exec(firstLine.trim());
  if (!match) return null;

  const rawArgs = (match[1] ?? "").trim();
  const tokens = rawArgs.length > 0 ? rawArgs.split(/\s+/u) : [];

  let fields: RunCommandFields = {};
  for (const token of tokens) {
    const parsed = parseRunCommandToken(token);
    const merged = parsed && mergeRunCommandFields(fields, parsed);
    if (!merged) return null;
    fields = merged;
  }

  const note = noteLines.join("\n").trim();
  return { ...fields, ...(note ? { note } : {}) };
}
