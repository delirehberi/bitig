/**
 * Why a run failed (#BIT-293). Bitig owns the failure vocabulary and the stop-text patterns, so failover
 * (#BIT-291) and the failure view (#BIT-306) read the same class for the same message. Environment-neutral:
 * only ECMAScript built-ins, no Node, DOM or Workers APIs.
 */

/** Classes a provider reports. Failover acts on these. */
type ProviderRunFailureClass =
  "usage_limit" | "transient" | "credit" | "provider_sign_in" | "provider_entity_not_found";

/** Classes read from a runtime's stop text. */
type StopTextOnlyFailureClass = "model_unavailable" | "context_limit" | "agent_error" | "unknown";

/** The classes `classifyRunStop` can return. */
type StopTextRunFailureClass = ProviderRunFailureClass | StopTextOnlyFailureClass;

export const PROVIDER_FAMILIES = ["claude", "openai", "gemini"] as const;
export type ProviderFamily = (typeof PROVIDER_FAMILIES)[number];

export interface RunStopClassification {
  readonly class: StopTextRunFailureClass;
  readonly message: string;
  /** ISO 8601 reset time. Only set for `usage_limit` when the text names a time Bitig can place. */
  readonly resetAt?: string | undefined;
}

export const PROVIDER_LABELS: Readonly<Record<ProviderFamily, string>> = {
  claude: "Claude",
  openai: "OpenAI",
  gemini: "Antigravity",
};

/** The Google API `NOT_FOUND` message Antigravity ends a turn with (#BIT-336). */
const ENTITY_NOT_FOUND_PATTERN = /requested entity was not found/i;
const ENTITY_NOT_FOUND_MESSAGE_PATTERN = /^requested entity was not found\.?$/i;

/** A duration as a limit notice writes it: "4 days", "10 hours", "45 minutes", "2h", "13m". */
const NOTICE_DURATION = String.raw`\d+\s*(?:days?|hours?|hrs?|h|minutes?|mins?|m)\b`;
/**
 * The whole notice a provider ends a turn with when it is out of usage, e.g. "Usage Limit Reached" and
 * "Your limit will reset in 4 days, 10 hours". Anchored at both ends, so a reply that only mentions a
 * limit inside longer prose does not match.
 */
const USAGE_LIMIT_NOTICE_PATTERN = new RegExp(
  String.raw`^(?:usage|rate) limit reached\.?` +
    String.raw`(?:\s+your (?:usage )?limit will reset in ${NOTICE_DURATION}(?:[\s,]+(?:and\s+)?${NOTICE_DURATION})*\.?)?$`,
  "i",
);

/**
 * Whether `text` is the provider's `NOT_FOUND` message and nothing else. Stricter than the stop-text
 * pattern: it is applied to the last message of a turn that reports success, where an agent may well
 * quote the message inside a normal reply.
 */
export function isProviderEntityNotFoundMessage(text: string): boolean {
  return ENTITY_NOT_FOUND_MESSAGE_PATTERN.test(text.trim());
}

/**
 * Whether `text` is a provider usage-limit notice and nothing else (#BIT-421). Applied to the last
 * message of a turn that reports success, so only the whole notice counts, never a sentence about limits.
 */
export function isProviderUsageLimitMessage(text: string): boolean {
  return USAGE_LIMIT_NOTICE_PATTERN.test(text.trim());
}

interface StopPattern {
  readonly class: StopTextRunFailureClass;
  readonly pattern: RegExp;
}

/** Phrasing specific to one provider. Checked before the shared table. */
const FAMILY_PATTERNS: Readonly<Record<ProviderFamily, readonly StopPattern[]>> = {
  claude: [
    { class: "usage_limit", pattern: /usage limit|hit your (?:usage )?limit|rate limit reached/i },
    { class: "credit", pattern: /credit balance is too low/i },
  ],
  openai: [
    { class: "usage_limit", pattern: /usage_limit_exceeded|usage limit|rate limit reached/i },
    { class: "credit", pattern: /insufficient_quota|exceeded your current quota|billing hard limit/i },
  ],
  gemini: [
    {
      class: "usage_limit",
      pattern: /usage limit reached|quota (?:exhausted|exceeded)|rate limit (?:reached|exceeded)/i,
    },
    { class: "credit", pattern: /out of credits|credit balance (?:is )?(?:too low|exhausted)/i },
  ],
};

/** Shared phrasing. Checked after the family table, so a limit message never falls into `transient`. */
const SHARED_PATTERNS: readonly StopPattern[] = [
  {
    class: "provider_sign_in",
    pattern: /sign.?in expired|please run \/login|token.*expired|unauthori[sz]ed|authentication_error|\b401\b/i,
  },
  // The provider does not say what is missing (model, session or another resource), so this is its own class.
  { class: "provider_entity_not_found", pattern: ENTITY_NOT_FOUND_PATTERN },
  {
    class: "model_unavailable",
    pattern:
      /did not accept the model|no model\b|model .*(?:not found|does not exist)|unsupported value|invalid (?:model|option)/i,
  },
  { class: "context_limit", pattern: /context_length_exceeded|context (?:length|window)|prompt is too long/i },
  {
    class: "transient",
    pattern:
      /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|socket hang up|network error|connection (?:reset|refused|closed)|fetch failed|timed? ?out|\b429\b|\b50[023]\b|\b529\b|overloaded/i,
  },
  { class: "agent_error", pattern: /agent (?:error|crashed|failed)|runtime error|unexpected error|internal error/i },
];

const MODEL_NAME_PATTERN = /\bmodel\s*[`"']([^`"']+)[`"']/i;
/** "resets in 4 days, 10 hours", "resets in 2h 13m", "resets in 45m", "try again in 2h". */
const RELATIVE_RESET_PATTERN =
  /\b(?:resets?|try again)\s+in\s+(?:(\d+)\s*d(?:ays?)?\b[\s,]*)?(?:(\d+)\s*h(?:ours?|rs?)?\b[\s,]*)?(?:(\d+)\s*m(?:in(?:utes?)?)?\b)?/i;
/** "resets 3pm (Europe/Istanbul)", "resets at 18:00 UTC", "try again at 3:15 PM (America/New_York)". */
const CLOCK_RESET_PATTERN =
  /\b(?:resets?|try again at)\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s*\(([^)]+)\)|\s*(UTC|GMT)\b)?/i;

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;
const HOURS_PER_HALF_DAY = 12;
const LAST_HOUR_OF_DAY = 23;
const LAST_MINUTE_OF_HOUR = 59;
const UNKNOWN_MESSAGE = "The run stopped for an unrecognised reason.";

interface ZonedFields {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

/**
 * Reads the wall-clock fields of `instant` in `timeZone`. An unknown zone name comes from provider text,
 * so it yields no fields rather than an exception; the caller then reports no reset time.
 */
function zonedFields(instant: number, timeZone: string): ZonedFields | undefined {
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
  } catch {
    return undefined;
  }
  const parts = new Map(formatter.formatToParts(new Date(instant)).map((part) => [part.type, Number(part.value)]));
  const year = parts.get("year");
  const month = parts.get("month");
  const day = parts.get("day");
  const hour = parts.get("hour");
  const minute = parts.get("minute");
  const second = parts.get("second");
  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    hour === undefined ||
    minute === undefined ||
    second === undefined
  ) {
    return undefined;
  }
  return { year, month, day, hour, minute, second };
}

/** Offset of `timeZone` from UTC at `instant`, in milliseconds. */
function zoneOffsetMs(instant: number, timeZone: string): number | undefined {
  const fields = zonedFields(instant, timeZone);
  if (!fields) return undefined;
  const wallAsUtc = Date.UTC(fields.year, fields.month - 1, fields.day, fields.hour, fields.minute, fields.second);
  return wallAsUtc - instant;
}

/** Converts a wall-clock time (expressed as UTC milliseconds) in `timeZone` to a real instant. */
function wallClockToInstant(wallMs: number, timeZone: string): number | undefined {
  // Two passes so an offset that changes across a DST boundary still resolves to the right instant.
  const firstOffset = zoneOffsetMs(wallMs, timeZone);
  if (firstOffset === undefined) return undefined;
  const secondOffset = zoneOffsetMs(wallMs - firstOffset, timeZone);
  if (secondOffset === undefined) return undefined;
  return wallMs - secondOffset;
}

/** The next instant after `now` at which the zone's clock reads `hour:minute`. */
function nextZonedTime(hour: number, minute: number, timeZone: string, now: Date): Date | undefined {
  const today = zonedFields(now.getTime(), timeZone);
  if (!today) return undefined;
  for (const dayOffset of [0, 1]) {
    const wallMs = Date.UTC(today.year, today.month - 1, today.day + dayOffset, hour, minute);
    const instant = wallClockToInstant(wallMs, timeZone);
    if (instant === undefined) return undefined;
    if (instant > now.getTime()) return new Date(instant);
  }
  return undefined;
}

function parseClockTime(hourText: string, minuteText: string | undefined, meridiem: string | undefined) {
  if (minuteText === undefined && meridiem === undefined) return undefined;
  const minute = Number(minuteText ?? 0);
  if (minute > LAST_MINUTE_OF_HOUR) return undefined;
  const hourValue = Number(hourText);
  if (meridiem === undefined) {
    return hourValue <= LAST_HOUR_OF_DAY ? { hour: hourValue, minute } : undefined;
  }
  if (hourValue < 1 || hourValue > HOURS_PER_HALF_DAY) return undefined;
  const isPm = meridiem.toLowerCase() === "pm";
  return { hour: (hourValue % HOURS_PER_HALF_DAY) + (isPm ? HOURS_PER_HALF_DAY : 0), minute };
}

/** Reads a reset time from the text. Returns undefined when the text names no time Bitig can place. */
function parseResetAt(text: string, now: Date): string | undefined {
  const relative = parseRelativeResetAt(text, now);
  if (relative !== undefined) return relative;
  const clock = CLOCK_RESET_PATTERN.exec(text);
  if (clock?.[1] === undefined) return undefined;
  const timeZone = clock[4] ?? clock[5];
  if (timeZone === undefined) return undefined;
  const time = parseClockTime(clock[1], clock[2], clock[3]);
  if (!time) return undefined;
  return nextZonedTime(time.hour, time.minute, timeZone, now)?.toISOString();
}

function parseRelativeResetAt(text: string, now: Date): string | undefined {
  const relative = RELATIVE_RESET_PATTERN.exec(text);
  if (!relative) return undefined;
  const days = Number(relative[1] ?? 0);
  const hours = Number(relative[2] ?? 0);
  const minutes = Number(relative[3] ?? 0);
  const total = days * MS_PER_DAY + hours * MS_PER_HOUR + minutes * MS_PER_MINUTE;
  return total > 0 ? new Date(now.getTime() + total).toISOString() : undefined;
}

function describeClass(cls: StopTextRunFailureClass, family: ProviderFamily, model: string | undefined): string {
  const label = PROVIDER_LABELS[family];
  switch (cls) {
    case "usage_limit":
      return `${label} has hit its usage limit.`;
    case "transient":
      return `${label} had a temporary network or overload error.`;
    case "credit":
      return `${label} has no credit left for this account.`;
    case "provider_sign_in":
      return `${label} needs to be signed in again.`;
    case "model_unavailable":
      return describeUnavailableModel(label, model);
    case "provider_entity_not_found":
      return `${label} answered "Requested entity was not found."`;
    case "context_limit":
      return `The run exceeded the ${label} context window.`;
    case "agent_error":
      return "The agent stopped with an error.";
    case "unknown":
      return UNKNOWN_MESSAGE;
  }
}

function describeUnavailableModel(label: string, model: string | undefined): string {
  return model === undefined
    ? `${label} rejected the requested model or an option.`
    : `${label} has no model ${model}.`;
}

/**
 * Classifies a stop text from a runtime. Family phrasing is matched first, then the shared table.
 * `unknown` is returned when nothing matches; the caller keeps the raw text.
 * `now` anchors relative reset times ("in 2h 13m") and the day for clock times ("resets 3pm").
 */
export function classifyRunStop(
  text: string,
  providerFamily: ProviderFamily,
  now: Date = new Date(),
): RunStopClassification {
  const matched = [...FAMILY_PATTERNS[providerFamily], ...SHARED_PATTERNS].find((entry) => entry.pattern.test(text));
  if (!matched) return { class: "unknown", message: describeClass("unknown", providerFamily, undefined) };

  if (matched.class === "usage_limit") {
    const resetAt = parseResetAt(text, now);
    return {
      class: matched.class,
      message: describeClass(matched.class, providerFamily, undefined),
      resetAt,
    };
  }
  const model = matched.class === "model_unavailable" ? MODEL_NAME_PATTERN.exec(text)?.[1] : undefined;
  return { class: matched.class, message: describeClass(matched.class, providerFamily, model) };
}
