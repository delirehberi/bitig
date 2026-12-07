import { env } from "cloudflare:workers";
import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import {
  CHILD_TASK_ID,
  OTHER_PROJECT_ID,
  PARENT_TASK_ID,
  PROJECT_ID,
  STARTED_AT,
  applyPre0027Migrations,
  applyRunOrchestrationMigrations,
} from "./t3-store-fixtures";

export const ORG_B_ID = "01a10000-0000-7000-8000-000000000022";
const ORG_B_PROJECT_ID = "01a14ecf-281e-7436-8c52-a524c5fabc99";
export const ORG_B_TASK_ID = "01a14ecf-281e-7436-8c52-a524c5fabd99";
export const CHILD_TWO_TASK_ID = "01a14ecf-281e-7436-8c52-a524c5fabd03";
export const CHILD_THREE_TASK_ID = "01a14ecf-281e-7436-8c52-a524c5fabd04";

export async function setupRunOrchestration(): Promise<void> {
await applyPre0027Migrations();
await applyRunOrchestrationMigrations();
  await env.DB.prepare(
    "INSERT INTO organisations (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(ORG_B_ID, "Second Org", "second", STARTED_AT, STARTED_AT)
    .run();
  await env.DB.prepare("INSERT INTO projects (id, org_id, name) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?)")
    .bind(
      PROJECT_ID,
      DEFAULT_ORGANISATION_ID,
      "Bitig",
      OTHER_PROJECT_ID,
      DEFAULT_ORGANISATION_ID,
      "Other",
      ORG_B_PROJECT_ID,
      ORG_B_ID,
      "Org B Project",
    )
    .run();
  await env.DB.prepare(
    "INSERT INTO tasks (id, project_id, title) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?), (?, ?, ?), (?, ?, ?)",
  )
    .bind(
      PARENT_TASK_ID,
      PROJECT_ID,
      "Umbrella",
      CHILD_TASK_ID,
      PROJECT_ID,
      "Child 1",
      CHILD_TWO_TASK_ID,
      PROJECT_ID,
      "Child 2",
      CHILD_THREE_TASK_ID,
      PROJECT_ID,
      "Child 3",
      ORG_B_TASK_ID,
      ORG_B_PROJECT_ID,
      "Org B Task",
    )
    .run();
}
