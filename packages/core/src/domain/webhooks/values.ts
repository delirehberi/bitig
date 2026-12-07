import type { TaskPriority } from "../types";
import { TASK_PRIORITIES } from "../constants";

const FORBIDDEN_PATH_SEGMENTS = new Set(["__proto__", "prototype", "constructor"]);

export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function recordValue(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return isRecord(value) ? value : undefined;
}

export function firstText(values: readonly unknown[]): string | undefined {
  for (const value of values) {
    const text = asNonEmptyString(value);
    if (text !== undefined) return text;
  }
  return undefined;
}

export function prefixTitle(title: string | undefined, prefix: string | undefined): string | undefined {
  if (title === undefined || prefix === undefined || title.startsWith(prefix)) return title;
  return `${prefix} ${title}`;
}

export function metadataLines(entries: readonly (readonly [string, string | undefined])[]): string[] {
  return entries.flatMap(([label, value]) => (value === undefined ? [] : [`- **${label}:** ${value}`]));
}

const PRIORITY_ALIASES: Readonly<Record<string, TaskPriority>> = {
  fatal: "urgent",
  blocker: "urgent",
  critical: "urgent",
  highest: "urgent",
  sev0: "urgent",
  sev1: "urgent",
  p0: "urgent",
  p1: "urgent",
  error: "high",
  high: "high",
  major: "high",
  sev2: "high",
  p2: "high",
  warning: "medium",
  warn: "medium",
  medium: "medium",
  normal: "medium",
  moderate: "medium",
  sev3: "medium",
  p3: "medium",
  info: "low",
  low: "low",
  minor: "low",
  sev4: "low",
  p4: "low",
  debug: "trivial",
  trivial: "trivial",
  lowest: "trivial",
  cosmetic: "trivial",
  p5: "trivial",
};

/**
 * Safely resolves a dot-separated path (e.g. `issue.fields.summary` or `items.0.name`)
 * against an arbitrary parsed JSON value without prototype traversal.
 */
export function resolveJsonPath(root: unknown, path: string): unknown {
  const segments = path
    .split(".")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
  if (segments.length === 0) return undefined;

  let current: unknown = root;
  for (const segment of segments) {
    if (FORBIDDEN_PATH_SEGMENTS.has(segment)) return undefined;
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) return undefined;
      current = current[index];
      continue;
    }
    if (isRecord(current) && Object.prototype.hasOwnProperty.call(current, segment)) {
      current = current[segment];
      continue;
    }
    return undefined;
  }
  return current;
}

export function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return undefined;
}

/** Extracts readable plain text from an Atlassian Document Format (ADF) node or string. */
export function extractTextOrAdf(value: unknown): string | undefined {
  const direct = asNonEmptyString(value);
  if (direct !== undefined) return direct;
  if (!isRecord(value)) return undefined;

  const chunks: string[] = [];
  function walk(node: unknown): void {
    if (!isRecord(node)) return;
    if (typeof node.text === "string") {
      chunks.push(node.text);
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child);
      }
      if (node.type === "paragraph" || node.type === "heading" || node.type === "listItem") {
        chunks.push("\n");
      }
    }
  }
  walk(value);
  const joined = chunks.join("").trim();
  return joined.length > 0 ? joined : undefined;
}

/** Maps common external priority / severity names to Bitig's `TaskPriority`. */
export function normalizeExternalPriority(value: unknown): TaskPriority | undefined {
  const raw = isRecord(value) ? asNonEmptyString(value.name ?? value.id ?? value.level) : asNonEmptyString(value);
  if (raw === undefined) return undefined;
  const lower = raw.toLowerCase();
  if ((TASK_PRIORITIES as readonly string[]).includes(lower)) {
    return lower as TaskPriority;
  }
  return Object.hasOwn(PRIORITY_ALIASES, lower) ? PRIORITY_ALIASES[lower] : undefined;
}

export function normalizeExternalLabels(value: unknown): string[] {
  if (typeof value === "string") {
    return value
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const item of value) {
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (trimmed.length > 0) result.push(trimmed);
    } else if (isRecord(item)) {
      const name = externalLabelName(item);
      if (name !== undefined) result.push(name);
    }
  }
  return result;
}

function externalLabelName(item: Readonly<Record<string, unknown>>): string | undefined {
  return asNonEmptyString(item.name ?? item.label ?? item.key ?? item.value);
}

export interface ExtractedFields {
  title?: string | undefined;
  description?: string | undefined;
  priority?: TaskPriority | undefined;
  labels?: string[] | undefined;
}
