import {
  RunMilestoneDetailSchema,
  defaultIdGenerator,
  describeRunMilestone,
  formatTaskCode,
  isRunNotificationLevel,
  resolveRunNotificationLevel,
  shouldNotifyRunMilestone,
  type RunMilestoneDetail,
} from "@bitig/core";
import { parseConfig } from "../config";
import { buildRunNotificationDigestEmail, createMailer, type RunNotificationDigestItem } from "../mailer";

const RUN_EMAIL_DELAY_MS = 3 * 60 * 1000;
const RUN_EMAIL_CLAIM_LEASE_MS = 10 * 60 * 1000;
const RUN_EMAIL_BATCH_LIMIT = 100;

interface RunEmailCandidate {
  readonly milestoneId: string;
  readonly orgId: string;
  readonly userId: string;
  readonly taskId: string;
  readonly milestoneRunId: string;
  readonly createdAt: number;
  readonly detail: string;
  readonly taskLevel: string | null;
  readonly projectLevel: string | null;
  readonly taskStatus: string;
  readonly taskNeedsHuman: string | null;
  readonly currentRunId: string | null;
  readonly currentRunState: string | null;
  readonly commentAfter: number | null;
  readonly progressedAfter: number | null;
}

interface PendingRunEmail extends RunNotificationDigestItem {
  readonly id: string;
  readonly userId: string;
  readonly email: string;
}

export interface PendingRunEmailRow {
  readonly id: string;
  readonly user_id: string;
  readonly email: string;
  readonly task_title: string;
  readonly project_key: string;
  readonly task_number: number | null;
  readonly task_id: string;
  readonly detail: string;
}

interface RunEmailDigest {
  readonly email: string;
  readonly items: PendingRunEmail[];
  readonly ids: string[];
}

export function groupRunEmailDigests(rows: readonly PendingRunEmailRow[], origin: string): Map<string, RunEmailDigest> {
  const grouped = new Map<string, RunEmailDigest>();
  for (const row of rows) {
    const detail = parseRunMilestoneDetail(row.detail);
    const taskRef = row.task_number === null ? row.task_id : formatTaskCode(row.project_key, row.task_number);
    const item: PendingRunEmail = {
      id: row.id,
      userId: row.user_id,
      email: row.email,
      taskTitle: row.task_title,
      taskRef,
      taskUrl: new URL(`/tasks?task=${encodeURIComponent(taskRef)}`, origin).href,
      eventTitle: describeRunMilestone(detail).titleSuffix,
    };
    const digest = grouped.get(row.user_id) ?? { email: row.email, items: [], ids: [] };
    digest.items.push(item);
    digest.ids.push(row.id);
    grouped.set(row.user_id, digest);
  }
  return grouped;
}

function parseRunMilestoneDetail(raw: string): RunMilestoneDetail {
  return RunMilestoneDetailSchema.parse(JSON.parse(raw) as unknown);
}

function isRunEmailStillRelevant(candidate: RunEmailCandidate, detail: RunMilestoneDetail): boolean {
  if (candidate.taskStatus === "done") return false;
  if (detail.kind === "question") return candidate.commentAfter === null;
  if (detail.kind === "stuck") return candidate.progressedAfter === null;
  if (detail.kind === "run_summary" && detail.state === "failed") return isFailedRunStillCurrent(candidate);
  if (detail.kind === "blocked") return isBlockedRunStillRelevant(candidate, detail);
  return true;
}

function isFailedRunStillCurrent(candidate: RunEmailCandidate): boolean {
  return candidate.currentRunId === candidate.milestoneRunId && candidate.currentRunState === "failed";
}

function isBlockedRunStillRelevant(candidate: RunEmailCandidate, detail: RunMilestoneDetail): boolean {
  if (detail.kind !== "blocked") return true;
  if (detail.approval?.decision) return false;
  return candidate.taskNeedsHuman !== null || detail.approval !== undefined;
}

async function enqueueRunEmailCandidates(env: Env, now: number): Promise<void> {
  const cutoff = now - RUN_EMAIL_DELAY_MS;
  const candidates = await env.DB.prepare(
    `SELECT rm.id AS "milestoneId", rm.run_id AS "milestoneRunId", p.org_id AS "orgId", u.id AS "userId", t.id AS "taskId",
      rm.created_at AS "createdAt", rm.detail AS "detail", t.run_notification_level AS "taskLevel",
      p.run_notification_level AS "projectLevel", t.status AS "taskStatus", t.needs_human AS "taskNeedsHuman",
      r.id AS "currentRunId", r.state AS "currentRunState",
      (SELECT MAX(c.created_at) FROM comments c WHERE c.task_id = t.id AND c.created_at > rm.created_at) AS "commentAfter",
      (SELECT MAX(pm.created_at) FROM run_milestones pm WHERE pm.run_id = rm.run_id AND pm.created_at > rm.created_at
        AND json_extract(pm.detail, '$.kind') NOT IN ('stuck', 'checks_result')) AS "progressedAfter"
    FROM run_milestones rm
    JOIN tasks t ON t.id = rm.task_id
    JOIN projects p ON p.id = t.project_id
    JOIN memberships m ON m.org_id = p.org_id
    JOIN users u ON u.id = m.user_id
    LEFT JOIN agent_runs r ON r.task_id = t.id AND r.id = rm.run_id
    WHERE rm.created_at <= ? AND u.status = 'active' AND u.deleted_at IS NULL
      AND u.email_verified_at IS NOT NULL AND u.run_notification_email_enabled = 1
      AND u.email NOT LIKE '%@nostr.local'
      AND NOT EXISTS (SELECT 1 FROM run_notification_emails q WHERE q.user_id = u.id AND q.milestone_id = rm.id)
    ORDER BY rm.created_at ASC LIMIT ?`,
  )
    .bind(cutoff, RUN_EMAIL_BATCH_LIMIT)
    .all<RunEmailCandidate>();

  for (const candidate of candidates.results) {
    const detail = parseRunMilestoneDetail(candidate.detail);
    const taskLevel = isRunNotificationLevel(candidate.taskLevel) ? candidate.taskLevel : null;
    const projectLevel = isRunNotificationLevel(candidate.projectLevel) ? candidate.projectLevel : null;
    if (!shouldNotifyRunMilestone(resolveRunNotificationLevel(projectLevel, taskLevel), detail)) continue;
    if (!isRunEmailStillRelevant(candidate, detail)) continue;
    await env.DB.prepare(
      `INSERT OR IGNORE INTO run_notification_emails (id, org_id, user_id, task_id, milestone_id, available_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        defaultIdGenerator(),
        candidate.orgId,
        candidate.userId,
        candidate.taskId,
        candidate.milestoneId,
        candidate.createdAt + RUN_EMAIL_DELAY_MS,
      )
      .run();
  }
}

async function sendPendingRunEmailDigests(env: Env, now: number): Promise<void> {
  const rows = await env.DB.prepare(
    `SELECT q.id AS id, u.id AS user_id, u.email AS email, t.title AS task_title,
      p.key AS project_key, t.number AS task_number, t.id AS task_id, rm.detail AS detail
    FROM run_notification_emails q
    JOIN users u ON u.id = q.user_id
    JOIN tasks t ON t.id = q.task_id
    JOIN projects p ON p.id = t.project_id
    JOIN run_milestones rm ON rm.id = q.milestone_id
    WHERE q.sent_at IS NULL AND q.available_at <= ? AND u.run_notification_email_enabled = 1
      AND (q.claimed_at IS NULL OR q.claimed_at <= ?)
    ORDER BY q.available_at ASC LIMIT ?`,
  )
    .bind(now, now - RUN_EMAIL_CLAIM_LEASE_MS, RUN_EMAIL_BATCH_LIMIT)
    .all<PendingRunEmailRow>();
  const config = parseConfig(env);
  const origin = config.ALLOWED_ORIGINS[0];
  if (!origin || rows.results.length === 0) return;
  const grouped = groupRunEmailDigests(rows.results, origin);
  const mailer = createMailer({
    emailBinding: env.EMAIL,
    resendApiKey: config.RESEND_API_KEY,
    mailFrom: config.MAIL_FROM,
  });
  for (const [userId, digest] of grouped) await sendDigest({ env, mailer, userId, digest, now });
}

async function sendDigest(options: {
  readonly env: Env;
  readonly mailer: ReturnType<typeof createMailer>;
  readonly userId: string;
  readonly digest: RunEmailDigest;
  readonly now: number;
}): Promise<void> {
  const { env, mailer, userId, digest, now } = options;
  const placeholders = sqlPlaceholders(digest.ids.length);
  const claim = await env.DB.prepare(
    `UPDATE run_notification_emails SET claimed_at = ? WHERE user_id = ? AND sent_at IS NULL AND available_at <= ?
      AND (claimed_at IS NULL OR claimed_at <= ?) AND id IN (${placeholders})
      AND EXISTS (SELECT 1 FROM users u WHERE u.id = ? AND u.run_notification_email_enabled = 1)`,
  )
    .bind(now, userId, now, now - RUN_EMAIL_CLAIM_LEASE_MS, ...digest.ids, userId)
    .run();
  if (claim.meta.changes !== digest.ids.length) {
    await releaseDigestClaims({ env, userId, ids: digest.ids, placeholders, now });
    return;
  }
  try {
    await mailer.send(buildRunNotificationDigestEmail(digest.email, digest.items));
    await env.DB.prepare(
      `UPDATE run_notification_emails SET sent_at = ?, claimed_at = NULL WHERE user_id = ?
        AND id IN (${placeholders}) AND sent_at IS NULL AND claimed_at = ?`,
    )
      .bind(now, userId, ...digest.ids, now)
      .run();
  } catch (error) {
    await releaseDigestClaims({ env, userId, ids: digest.ids, placeholders, now });
    console.error("sending run notification digest failed", { userId, count: digest.ids.length, error });
  }
}

async function releaseDigestClaims(options: {
  readonly env: Env;
  readonly userId: string;
  readonly ids: readonly string[];
  readonly placeholders: string;
  readonly now: number;
}): Promise<void> {
  const { env, userId, ids, placeholders, now } = options;
  await env.DB.prepare(
    `UPDATE run_notification_emails SET claimed_at = NULL WHERE user_id = ? AND claimed_at = ? AND id IN (${placeholders})`,
  )
    .bind(userId, now, ...ids)
    .run();
}

function sqlPlaceholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}

export async function deliverRunNotificationEmails(env: Env, now = Date.now()): Promise<void> {
  try {
    await enqueueRunEmailCandidates(env, now);
    await sendPendingRunEmailDigests(env, now);
  } catch (error) {
    console.error("processing run notification emails failed", { error });
  }
}
