import {
  MS_PER_MINUTE,
  MINUTES_PER_HOUR,
  MS_PER_HOUR,
  HOURS_PER_DAY,
  ISO_SUNDAY_DAY,
  ISO_THURSDAY_OFFSET,
  MS_PER_DAY,
  DAYS_PER_WEEK,
} from "./model";

/**
 * Formats a duration in milliseconds into a compact human-readable string (e.g. `20m`, `3h 20m`, `2d 4h`).
 */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0m";
  if (ms < MS_PER_MINUTE) return "< 1m";

  const totalMinutes = Math.floor(ms / MS_PER_MINUTE);
  if (totalMinutes < MINUTES_PER_HOUR) {
    return `${String(totalMinutes)}m`;
  }

  const totalHours = Math.floor(ms / MS_PER_HOUR);
  const remainingMinutes = totalMinutes % MINUTES_PER_HOUR;
  if (totalHours < HOURS_PER_DAY) {
    return remainingMinutes > 0 ? `${String(totalHours)}h ${String(remainingMinutes)}m` : `${String(totalHours)}h`;
  }

  const days = Math.floor(totalHours / HOURS_PER_DAY);
  const remainingHours = totalHours % HOURS_PER_DAY;
  return remainingHours > 0 ? `${String(days)}d ${String(remainingHours)}h` : `${String(days)}d`;
}

/**
 * Returns the ISO 8601 week key (`YYYY-Www`, UTC) for an ISO timestamp.
 */
export function isoWeekKey(isoTimestamp: string): string {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) return "unknown";

  const utcDate = new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()));
  const dayNum = utcDate.getUTCDay() || ISO_SUNDAY_DAY;
  utcDate.setUTCDate(utcDate.getUTCDate() + ISO_THURSDAY_OFFSET - dayNum);
  const yearStart = new Date(Date.UTC(utcDate.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utcDate.getTime() - yearStart.getTime()) / MS_PER_DAY + 1) / DAYS_PER_WEEK);
  return `${String(utcDate.getUTCFullYear())}-W${String(weekNo).padStart(2, "0")}`;
}
