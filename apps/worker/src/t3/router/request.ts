import { sortRunLevels } from "@bitig/core";
import {
  DEFAULT_ROUTER_EFFORT_VALUES,
  type RunProfileRouterContext,
  type RunProfileRouterTaskInput,
} from "./types";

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

  const levelKeys = sortedLevels.map((l) => l.key);
  const allowedLevels = new Set<string>(levelKeys);
  const allowedEffortsByLevel = new Map<string, ReadonlySet<string>>();
  const allEffortValues: string[] = [];

  for (const level of sortedLevels) {
    const explicitEfforts = context.effortValuesByLevel?.[level.key];
    let levelEfforts: readonly string[];
    if (explicitEfforts !== undefined) {
      levelEfforts = explicitEfforts.map((v) => v.trim()).filter(Boolean);
    } else {
      const configuredOpt = level.selection?.options?.find(
        (opt) =>
          (opt.id === "effort" || opt.id === "reasoningEffort" || opt.id === "thinkingEffort") &&
          typeof opt.value === "string",
      );
      const list: string[] = [...DEFAULT_ROUTER_EFFORT_VALUES];
      if (
        configuredOpt &&
        typeof configuredOpt.value === "string" &&
        configuredOpt.value.trim() &&
        !list.includes(configuredOpt.value.trim())
      ) {
        list.push(configuredOpt.value.trim());
      }
      levelEfforts = list;
    }
    allowedEffortsByLevel.set(level.key, new Set(levelEfforts));
    for (const val of levelEfforts) {
      if (!allEffortValues.includes(val)) {
        allEffortValues.push(val);
      }
    }
  }

  const rubricLines = sortedLevels.map((level, index) => {
    const efforts = [...(allowedEffortsByLevel.get(level.key) ?? [])];
    const effortNote =
      efforts.length > 0 ? ` (supported effort values: ${efforts.join(", ")})` : "";
    return `${String(index + 1)}. "${level.key}" — ${level.label}: ${level.description}${effortNote}`;
  });

  const systemPrompt = [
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

  const sanitizedInput = sanitizeRouterState(task, context);

  const properties: Record<string, unknown> = {
    level: {
      type: "string",
      enum: levelKeys,
      description: "The chosen organisation run level key.",
    },
    ...(allEffortValues.length > 0
      ? {
          effort: {
            type: "string",
            enum: allEffortValues,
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

  const jsonSchema = {
    type: "object" as const,
    properties,
    required: ["level", "touches", "parallelSafe", "reason", "confidence"] as const,
    additionalProperties: false as const,
  };

  return {
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: JSON.stringify(sanitizedInput) },
    ],
    jsonSchema,
    allowedLevels,
    allowedEffortsByLevel,
  };
}
