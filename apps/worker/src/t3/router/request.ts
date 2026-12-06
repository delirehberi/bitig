import { type RunLevel, sortRunLevels } from "@bitig/core";
import type { RunProfileRouterContext, RunProfileRouterTaskInput } from "./types";
import { configuredEffort, withDefaultEfforts } from "./efforts";

export const DEFAULT_REPO_MAP = [
  "apps/cli",
  "apps/web",
  "apps/worker",
  "packages/core",
  "packages/mcp-server",
  "packages/mcp-tools",
  "packages/storage-api",
  "packages/storage-d1",
  "packages/storage-fs",
  "packages/storage-md",
] as const;

export interface BuiltRouterRequest {
  readonly messages: readonly [
    { readonly role: "system"; readonly content: string },
    { readonly role: "user"; readonly content: string },
  ];
  readonly jsonSchema: {
    readonly type: "object";
    readonly properties: Record<string, unknown>;
    readonly required: readonly string[];
    readonly additionalProperties: false;
  };
  readonly allowedLevels: ReadonlySet<string>;
  readonly allowedEffortsByLevel: ReadonlyMap<string, ReadonlySet<string>>;
}

/** The non-sensitive task fields sent to any router: never comments, attachments, secrets or model names. */
export function sanitizeRouterState(task: RunProfileRouterTaskInput, context: RunProfileRouterContext) {
  return {
    title: task.title.trim(),
    description: (task.description ?? "").trim(),
    checklist: (task.checklist ?? []).map((item) => ({
      text: item.text,
      done: item.done,
    })),
    labels: [...(task.labels ?? [])],
    serialPaths: [...(context.serialPaths ?? [])],
    repoMap: [...(context.repoMap ?? DEFAULT_REPO_MAP)],
  };
}

/** The efforts a level accepts: the ones the caller lists, or the defaults plus the configured effort. */
function allowedEfforts(level: RunLevel, context: RunProfileRouterContext): string[] {
  const explicitEfforts = context.effortValuesByLevel?.[level.key];
  if (explicitEfforts !== undefined) {
    return explicitEfforts.map((effort) => effort.trim()).filter(Boolean);
  }
  return withDefaultEfforts(configuredEffort(level.selection)?.trim()).filter(Boolean);
}

function buildSystemPrompt(
  levels: readonly RunLevel[],
  effortsByLevel: ReadonlyMap<string, ReadonlySet<string>>,
): string {
  const rubricLines = levels.map((level, index) => {
    const efforts = [...(effortsByLevel.get(level.key) ?? [])];
    const effortNote =
      efforts.length > 0 ? ` (supported effort values: ${efforts.join(", ")})` : "";
    return `${String(index + 1)}. "${level.key}" — ${level.label}: ${level.description}${effortNote}`;
  });

  return [
    "You are a task run-profile router. Given a software engineering task, the project's serial paths, and the repository's top-level packages, suggest:",
    "- `level`: which organisation run level key best fits the task.",
    "- `effort`: optional effort value supported by that level.",
    "- `touches`: relative repository path globs the task is expected to modify.",
    "- `parallelSafe`: whether the task can safely run in parallel alongside sibling tasks when touched paths do not overlap (`false` if it touches serial paths, global config, migrations, or wide cross-cutting state).",
    "- `reason`: a concise 1-2 sentence explanation for the level and touched paths (never name a specific AI model).",
    "- `confidence`: a number between 0 and 1 indicating confidence in this classification.",
    "",
    "Organisation Run Levels (in order):",
    ...rubricLines,
    "",
    "Respond strictly with JSON matching the provided JSON schema.",
  ].join("\n");
}

function buildSuggestionProperties(
  levelKeys: readonly string[],
  efforts: readonly string[],
): Record<string, unknown> {
  return {
    level: {
      type: "string",
      enum: levelKeys,
      description: "The chosen organisation run level key.",
    },
    ...(efforts.length > 0
      ? {
          effort: {
            type: "string",
            enum: efforts,
            description: "Effort level offered by the chosen level.",
          },
        }
      : {}),
    touches: {
      type: "array",
      items: { type: "string" },
      description: "Relative repository path globs the task modifies.",
    },
    parallelSafe: {
      type: "boolean",
      description: "Whether the task is safe to run in parallel when touched paths are disjoint.",
    },
    reason: {
      type: "string",
      description: "Brief explanation for the chosen level and touched paths.",
    },
    confidence: {
      type: "number",
      minimum: 0,
      maximum: 1,
      description: "Confidence in [0, 1].",
    },
  };
}

/**
 * Generates the router messages and JSON schema from the organisation's ordered run levels
 * and the task's non-sensitive fields (`title`, `description`, `checklist`, `labels`,
 * project `serialPaths`, and top-level `repoMap`).
 *
 * Never includes comments, attachments, secrets, or model names.
 */
export function buildRouterRequest(
  task: RunProfileRouterTaskInput,
  context: RunProfileRouterContext,
): BuiltRouterRequest | null {
  const sortedLevels = sortRunLevels(context.levels);
  if (sortedLevels.length === 0) {
    return null;
  }

  const levelKeys = sortedLevels.map((level) => level.key);
  const allowedEffortsByLevel = new Map<string, ReadonlySet<string>>(
    sortedLevels.map((level) => [level.key, new Set(allowedEfforts(level, context))]),
  );
  const allEfforts = new Set([...allowedEffortsByLevel.values()].flatMap((efforts) => [...efforts]));

  return {
    messages: [
      { role: "system", content: buildSystemPrompt(sortedLevels, allowedEffortsByLevel) },
      { role: "user", content: JSON.stringify(sanitizeRouterState(task, context)) },
    ],
    jsonSchema: {
      type: "object",
      properties: buildSuggestionProperties(levelKeys, [...allEfforts]),
      required: ["level", "touches", "parallelSafe", "reason", "confidence"],
      additionalProperties: false,
    },
    allowedLevels: new Set(levelKeys),
    allowedEffortsByLevel,
  };
}
