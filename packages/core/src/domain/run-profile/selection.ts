import type { T3ModelSelection } from "../t3";
import type { RunLevel } from "./levels";
import type { RunProfileSource, TaskRunProfile } from "./profile";

export type RunSelectionSource =
  | "explicit"
  | "explicit_level"
  | "profile_override"
  | "profile_level"
  | "role_default_level"
  | "project_default_level"
  | "default";

type RunSelectionSkipRule = "explicit_level" | "profile_level" | "role_default_level" | "project_default_level";

type RunSelectionSkipReason = "unknown_level" | "unmapped_level";

interface SkippedRunSelectionRule {
  readonly rule: RunSelectionSkipRule;
  readonly levelKey: string;
  readonly reason: RunSelectionSkipReason;
  readonly message: string;
}

interface ExplicitRunModelInput {
  readonly providerInstanceId?: string | undefined;
  readonly model: string;
  readonly options?: T3ModelSelection["options"] | undefined;
}

export interface ResolveRunSelectionInput {
  /** Explicit model selection passed in the launch call or picked in the Start dialog. */
  readonly explicit?: T3ModelSelection | ExplicitRunModelInput | null | undefined;
  /** Optional explicit level key passed in the launch call (e.g. MCP `start_t3_thread({ level })`). */
  readonly explicitLevel?: string | null | undefined;
  /** The task's stored run profile, if any. */
  readonly profile?: Pick<TaskRunProfile, "level" | "effort" | "selection" | "source"> | null | undefined;
  /** The assigned role's default run level key (#BIT-231); a hint that only applies when the task has no profile level. */
  readonly roleDefaultLevel?: string | null | undefined;
  /** The project's default run level key, if configured. */
  readonly projectDefaultLevel?: string | null | undefined;
  /** The organisation's configured run levels (with model selections mapped for the target host). */
  readonly levels?: Iterable<RunLevel> | null | undefined;
}

export interface ResolvedRunSelection {
  /** Resolved T3 model selection, or `undefined` when falling back to the T3 default. */
  readonly selection?: T3ModelSelection | undefined;
  /** Where the resolved model selection came from. */
  readonly source: RunSelectionSource;
  /** The level key that resolved the selection, when resolved through a run level. */
  readonly levelKey?: string | undefined;
  /** Who authored the task profile when resolved from `profile_override` or `profile_level`. */
  readonly profileSource?: RunProfileSource | undefined;
  /** Ordered list of rules that were evaluated and skipped before reaching `source`. */
  readonly skipped: readonly SkippedRunSelectionRule[];
  /** Convenience summary of the first skipped rule's reason, if any rule was skipped. */
  readonly skippedReason?: string | undefined;
}

function cloneSelection(selection: T3ModelSelection): T3ModelSelection {
  return {
    providerInstanceId: selection.providerInstanceId.trim(),
    model: selection.model.trim(),
    ...(selection.options && selection.options.length > 0
      ? { options: selection.options.map((opt) => ({ id: opt.id, value: opt.value })) }
      : {}),
  };
}

function isValidSelection(selection: T3ModelSelection | null | undefined): selection is T3ModelSelection {
  return Boolean(
    selection &&
    typeof selection.providerInstanceId === "string" &&
    selection.providerInstanceId.trim().length > 0 &&
    typeof selection.model === "string" &&
    selection.model.trim().length > 0,
  );
}

/**
 * Resolves the T3 model selection for a launch (#BIT-184):
 * 1. `explicit`: an explicit model selection in the call or Start dialog.
 * 2. `explicitLevel`: an explicit level key in the call (if provided).
 * 3. `profile.selection`: the task run profile's explicit model override.
 * 4. `profile.level`: the task run profile's level key.
 * 5. `roleDefaultLevel`: the assigned role's level, only when the profile names no level.
 * 6. `projectDefaultLevel`: the project's default level key.
 * 7. Nothing (`selection: undefined`, `source: "default"`), meaning the T3 default.
 *
 * A level key that no longer exists in `levels`, or a level with no `selection` mapped,
 * records a `SkippedRunSelectionRule` and falls through to the next rule.
 */
export function resolveRunSelection(input: ResolveRunSelectionInput): ResolvedRunSelection {
  const skipped: SkippedRunSelectionRule[] = [];
  const levelsByKey = indexLevels(input.levels);
  const context = { skipped, levelsByKey };
  const explicit = resolveExplicitSelection(input.explicit, levelsByKey);
  const selected = explicit ??
    tryLevelRule(input.explicitLevel, "explicit_level", context) ??
    resolveProfileSelection(input.profile) ??
    tryLevelRule(input.profile?.level, "profile_level", context, input.profile) ??
    tryRoleLevelRule(input, context) ??
    tryLevelRule(input.projectDefaultLevel, "project_default_level", context) ?? { source: "default" as const };
  const firstSkip = skipped[0];
  return { ...selected, skipped, ...(firstSkip ? { skippedReason: firstSkip.message } : {}) };
}

function indexLevels(levels: ResolveRunSelectionInput["levels"]): ReadonlyMap<string, RunLevel> {
  return new Map(Array.from(levels ?? [], (level) => [level.key.trim().toLowerCase(), level]));
}

type SelectionResult = Omit<ResolvedRunSelection, "skipped" | "skippedReason">;

interface LevelRuleContext {
  readonly skipped: SkippedRunSelectionRule[];
  readonly levelsByKey: ReadonlyMap<string, RunLevel>;
}

function resolveExplicitSelection(
  explicit: ResolveRunSelectionInput["explicit"],
  levels: ReadonlyMap<string, RunLevel>,
): SelectionResult | undefined {
  if (!explicit || typeof explicit.model !== "string" || !explicit.model.trim()) return undefined;
  const model = explicit.model.trim();
  const explicitProvider = typeof explicit.providerInstanceId === "string" ? explicit.providerInstanceId.trim() : "";
  const providerInstanceId = explicitProvider || inferProvider(model, levels);
  return {
    selection: cloneSelection({
      providerInstanceId,
      model,
      ...(explicit.options ? { options: explicit.options } : {}),
    }),
    source: "explicit",
  };
}

function inferProvider(model: string, levels: ReadonlyMap<string, RunLevel>): string {
  for (const level of levels.values()) {
    if (level.selection?.model.trim() === model && level.selection.providerInstanceId.trim()) {
      return level.selection.providerInstanceId.trim();
    }
  }
  return "";
}

function resolveProfileSelection(profile: ResolveRunSelectionInput["profile"]): SelectionResult | undefined {
  if (!profile || !isValidSelection(profile.selection)) return undefined;
  return { selection: cloneSelection(profile.selection), source: "profile_override", profileSource: profile.source };
}

function applyProfileEffort(selection: T3ModelSelection, effort: string | undefined): T3ModelSelection {
  const trimmedEffort = effort?.trim();
  if (!trimmedEffort) return selection;
  const options = selection.options ? [...selection.options] : [];
  const effortIds = ["effort", "reasoningEffort", "thinking_level", "thinkingEffort"];
  const effortIndex = options.findIndex((option) => effortIds.includes(option.id));
  const currentOption = options[effortIndex];
  if (currentOption) options[effortIndex] = { id: currentOption.id, value: trimmedEffort };
  else options.push({ id: "effort", value: trimmedEffort });
  return { ...selection, options };
}

/** The role's level is a hint, so it never overrides a task's own profile level (#BIT-231). */
function tryRoleLevelRule(input: ResolveRunSelectionInput, context: LevelRuleContext): SelectionResult | undefined {
  if (input.profile?.level) return undefined;
  return tryLevelRule(input.roleDefaultLevel, "role_default_level", context);
}

function tryLevelRule(
  rawKey: string | null | undefined,
  rule: RunSelectionSkipRule,
  context: LevelRuleContext,
  profile?: ResolveRunSelectionInput["profile"],
): SelectionResult | undefined {
  const key = rawKey?.trim().toLowerCase();
  if (!key) return undefined;
  const level = context.levelsByKey.get(key);
  if (!level) {
    context.skipped.push({
      rule,
      levelKey: key,
      reason: "unknown_level",
      message: `Level "${key}" (${rule}) does not exist in the organisation's run levels`,
    });
    return undefined;
  }
  if (!isValidSelection(level.selection)) {
    context.skipped.push({
      rule,
      levelKey: level.key,
      reason: "unmapped_level",
      message: `Level "${level.key}" (${rule}) has no model mapped`,
    });
    return undefined;
  }
  return {
    selection: applyProfileEffort(cloneSelection(level.selection), profile?.effort),
    source: rule,
    levelKey: level.key,
    ...(profile?.source ? { profileSource: profile.source } : {}),
  };
}
