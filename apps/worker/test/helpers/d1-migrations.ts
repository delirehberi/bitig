/** Every D1 migration in order, so a spec can run on the real schema instead of hand-written tables. */
import m0000 from "../../../../packages/storage-d1/migrations/0000_confused_sage.sql?raw";
import m0001 from "../../../../packages/storage-d1/migrations/0001_task_checklist.sql?raw";
import m0002 from "../../../../packages/storage-d1/migrations/0002_project_resources.sql?raw";
import m0003 from "../../../../packages/storage-d1/migrations/0003_ticket_codes.sql?raw";
import m0004 from "../../../../packages/storage-d1/migrations/0004_task_needs_human.sql?raw";
import m0005 from "../../../../packages/storage-d1/migrations/0005_task_comments.sql?raw";
import m0006 from "../../../../packages/storage-d1/migrations/0006_project_archived.sql?raw";
import m0007 from "../../../../packages/storage-d1/migrations/0007_task_time_tracking.sql?raw";
import m0008 from "../../../../packages/storage-d1/migrations/0008_webhooks.sql?raw";
import m0009 from "../../../../packages/storage-d1/migrations/0009_task_llm_marking.sql?raw";
import m0010 from "../../../../packages/storage-d1/migrations/0010_task_pending_approval.sql?raw";
import m0011 from "../../../../packages/storage-d1/migrations/0011_task_depends_on.sql?raw";
import m0012 from "../../../../packages/storage-d1/migrations/0012_task_checkpoints.sql?raw";
import m0013 from "../../../../packages/storage-d1/migrations/0013_checkpoint_created_by.sql?raw";
import m0014 from "../../../../packages/storage-d1/migrations/0014_unique_task_number.sql?raw";
import m0015 from "../../../../packages/storage-d1/migrations/0015_task_attachments.sql?raw";
import m0016 from "../../../../packages/storage-d1/migrations/0016_condemned_siren.sql?raw";
import m0017 from "../../../../packages/storage-d1/migrations/0017_mcp_tokens.sql?raw";
import m0018 from "../../../../packages/storage-d1/migrations/0018_agent_run_model_selection.sql?raw";
import m0019 from "../../../../packages/storage-d1/migrations/0019_project_t3_threads.sql?raw";
import m0020 from "../../../../packages/storage-d1/migrations/0020_multi_user.sql?raw";
import m0021 from "../../../../packages/storage-d1/migrations/0021_agent_run_subagents.sql?raw";
import m0022 from "../../../../packages/storage-d1/migrations/0022_user_nip05.sql?raw";
import m0023 from "../../../../packages/storage-d1/migrations/0023_agent_run_git_metadata.sql?raw";
import m0024 from "../../../../packages/storage-d1/migrations/0024_t3_run_requests.sql?raw";
import m0025 from "../../../../packages/storage-d1/migrations/0025_multi_host_t3.sql?raw";
import m0026 from "../../../../packages/storage-d1/migrations/0026_project_mapping_workspace_root.sql?raw";
import m0027 from "../../../../packages/storage-d1/migrations/0027_run_orchestration.sql?raw";
import m0028 from "../../../../packages/storage-d1/migrations/0028_feedback_forms.sql?raw";
import m0029 from "../../../../packages/storage-d1/migrations/0029_task_parent_id.sql?raw";
import m0030 from "../../../../packages/storage-d1/migrations/0030_work_queues.sql?raw";
import m0031 from "../../../../packages/storage-d1/migrations/0031_agent_run_usage.sql?raw";
import m0032 from "../../../../packages/storage-d1/migrations/0032_provider_failover.sql?raw";
import m0033 from "../../../../packages/storage-d1/migrations/0033_run_milestones.sql?raw";
import m0034 from "../../../../packages/storage-d1/migrations/0034_run_controls.sql?raw";
import m0035 from "../../../../packages/storage-d1/migrations/0035_approval_gates.sql?raw";
import m0036 from "../../../../packages/storage-d1/migrations/0036_run_notification_level.sql?raw";
import m0037 from "../../../../packages/storage-d1/migrations/0037_project_t3_thread_mode.sql?raw";
import m0038 from "../../../../packages/storage-d1/migrations/0038_project_t3_thread_management.sql?raw";
import m0039 from "../../../../packages/storage-d1/migrations/0039_task_source_thread.sql?raw";
import m0040 from "../../../../packages/storage-d1/migrations/0040_project_thread_distillation.sql?raw";
import m0041 from "../../../../packages/storage-d1/migrations/0041_global_conversations.sql?raw";
import m0042 from "../../../../packages/storage-d1/migrations/0042_futuristic_darkhawk.sql?raw";
import m0043 from "../../../../packages/storage-d1/migrations/0043_romantic_tarot.sql?raw";
import m0044 from "../../../../packages/storage-d1/migrations/0044_task_handoffs.sql?raw";
import m0045 from "../../../../packages/storage-d1/migrations/0045_tearful_cargill.sql?raw";
import m0046 from "../../../../packages/storage-d1/migrations/0046_project_memory_authoritative_contradiction.sql?raw";
import m0047 from "../../../../packages/storage-d1/migrations/0047_memory_curation.sql?raw";
import m0048 from "../../../../packages/storage-d1/migrations/0048_long_tattoo.sql?raw";
import m0049 from "../../../../packages/storage-d1/migrations/0049_uneven_jetstream.sql?raw";
import m0050 from "../../../../packages/storage-d1/migrations/0050_flat_speedball.sql?raw";
import m0051 from "../../../../packages/storage-d1/migrations/0051_tiresome_morlun.sql?raw";
import m0052 from "../../../../packages/storage-d1/migrations/0052_new_oracle.sql?raw";
import m0053 from "../../../../packages/storage-d1/migrations/0053_young_yellowjacket.sql?raw";
import m0054 from "../../../../packages/storage-d1/migrations/0054_typical_random.sql?raw";
import m0055 from "../../../../packages/storage-d1/migrations/0055_cheerful_viper.sql?raw";
import m0056 from "../../../../packages/storage-d1/migrations/0056_special_wildside.sql?raw";
import m0057 from "../../../../packages/storage-d1/migrations/0057_fine_matthew_murdock.sql?raw";
import m0058 from "../../../../packages/storage-d1/migrations/0058_legal_colossus.sql?raw";
import m0059 from "../../../../packages/storage-d1/migrations/0059_old_the_initiative.sql?raw";
import m0060 from "../../../../packages/storage-d1/migrations/0060_redundant_solo.sql?raw";

const MIGRATIONS: readonly string[] = [
  m0000,
  m0001,
  m0002,
  m0003,
  m0004,
  m0005,
  m0006,
  m0007,
  m0008,
  m0009,
  m0010,
  m0011,
  m0012,
  m0013,
  m0014,
  m0015,
  m0016,
  m0017,
  m0018,
  m0019,
  m0020,
  m0021,
  m0022,
  m0023,
  m0024,
  m0025,
  m0026,
  m0027,
  m0028,
  m0029,
  m0030,
  m0031,
  m0032,
  m0033,
  m0034,
  m0035,
  m0036,
  m0037,
  m0038,
  m0039,
  m0040,
  m0041,
  m0042,
  m0043,
  m0044,
  m0045,
  m0046,
  m0047,
  m0048,
  m0049,
  m0050,
  m0051,
  m0052,
  m0053,
  m0054,
  m0055,
  m0056,
  m0057,
  m0058,
  m0059,
  m0060,
];

/** Runs a migration-style SQL script one statement at a time. */
export async function runStatements(db: D1Database, script: string): Promise<void> {
  const statements = script
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
  for (const statement of statements) {
    await db.prepare(statement).run();
  }
}

/** Applies all migrations once per isolated test storage; a no-op when the schema is already there. */
export async function applyD1Migrations(db: D1Database): Promise<void> {
  const existing = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'model_levels'")
    .first<{ name: string }>();
  if (existing) return;
  for (const migration of MIGRATIONS) await runStatements(db, migration);
}

// FTS5 shadow tables (`*_fts_*`) are left out: dropping their virtual table removes them.
const USER_TABLES =
  "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' " +
  "AND name NOT LIKE '%\\_fts\\_%' ESCAPE '\\'";

/** Table names ordered so that every table is dropped before the tables its foreign keys point at. */
async function tablesInDropOrder(db: D1Database): Promise<string[]> {
  const { results: tables } = await db.prepare(USER_TABLES).all<{ name: string }>();
  const { results: references } = await db
    .prepare(`SELECT t.name AS child, f."table" AS parent FROM (${USER_TABLES}) t, pragma_foreign_key_list(t.name) f`)
    .all<{ child: string; parent: string }>();
  const remaining = new Set(tables.map((table) => table.name));
  const ordered: string[] = [];
  while (remaining.size > 0) {
    const free = [...remaining].filter(
      (name) => !references.some((ref) => ref.parent === name && ref.child !== name && remaining.has(ref.child)),
    );
    if (free.length === 0) throw new Error(`Foreign key cycle among ${[...remaining].join(", ")}`);
    for (const name of free) remaining.delete(name);
    ordered.push(...free);
  }
  return ordered;
}

export async function dropAllTables(db: D1Database): Promise<void> {
  const tables = await tablesInDropOrder(db);
  if (tables.length > 0) await db.batch(tables.map((name) => db.prepare(`DROP TABLE \`${name}\``)));
}

/** Drops every table and re-applies the migrations, so a test starts from an empty database. */
export async function resetD1Schema(db: D1Database): Promise<void> {
  await dropAllTables(db);
  await applyD1Migrations(db);
}
