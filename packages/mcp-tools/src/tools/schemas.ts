/**
 * Input schema pieces and descriptions shared by several MCP tools.
 */
import {
  RunLevelKeySchema,
  RunProfileEffortSchema,
  RunProfileReasonSchema,
  RunProfileTouchesSchema,
  T3ModelSelectionSchema,
} from "@bitig/core";
import { z } from "zod";

export const RESOURCES_DESCRIPTION =
  "Links to outside resources in order, each { type, label, url }. type is repository, issue_tracker, design, documentation or other; url must be http(s). To add, edit or remove a link, send the full edited list.";

export const CHECKLIST_DESCRIPTION =
  "Subtasks in order, each { text, done }. To check, rename, reorder, add or remove an item, send the full edited list.";

export const NEEDS_HUMAN_DESCRIPTION =
  "Set when the task is blocked on a person: say what you need from them (a decision, an approval, access, an answer). The task then shows as needing a human until it is cleared.";

export const TASK_REF = z.string().min(1).describe("Task ID or ticket code, e.g. BIT-12");
export const DEPENDS_ON_DESCRIPTION =
  "Tasks this task depends on, as task IDs or ticket codes (e.g. ['BIT-1', 'BIT-2']). It cannot be started or completed until they are done or archived. Set it when breaking work into ordered tasks.";
export const SOURCE_THREAD_ID_DESCRIPTION =
  "ID of the Bitig conversation this task is drafted in. Pass it when the conversation prompt gives you one, so the draft shows up there for review.";
export const ROLE_ID_DESCRIPTION =
  "Role template ID the task is assigned to. The role's prompt starts the task's T3 thread when it is launched with start_t3_thread.";
export const PROJECT_REF = z.string().min(1).describe("Project ID or project key, e.g. BIT");
export const KEY_DESCRIPTION =
  "Project key for ticket codes (BIT in BIT-12): 2-10 letters or digits starting with a letter, unique across projects.";
export const WEBHOOK_MAPPING_DESCRIPTION =
  "Optional JSON dot-path mappings from incoming payload fields to task fields, e.g. { title: 'issue.fields.summary', description: 'issue.fields.description', priority: 'issue.fields.priority.name', labels: 'issue.fields.labels' }.";

const RUN_PROFILE_DESCRIPTION =
  "Optional run profile for the task: { level, effort, touches, parallelSafe, reason }. Stored with source 'agent' and never overwrites a profile set manually by a person.";

export const AgentRunProfileInputSchema = z
  .strictObject({
    level: RunLevelKeySchema.optional().describe(
      "Organisation run level key (call list_run_levels to inspect valid keys), e.g. 'cheap', 'standard', 'strong'",
    ),
    effort: RunProfileEffortSchema.optional().describe(
      "Optional effort value supported by the level's model, e.g. 'low', 'medium', 'high'",
    ),
    selection: T3ModelSelectionSchema.optional().describe(
      "Optional explicit model selection override ({ providerInstanceId, model, options })",
    ),
    touches: RunProfileTouchesSchema.optional().describe(
      "Relative repository path globs this task modifies, e.g. ['packages/core/**']",
    ),
    parallelSafe: z
      .boolean()
      .optional()
      .describe(
        "Whether this task is safe to run in parallel alongside sibling tasks when touched paths do not overlap",
      ),
    reason: RunProfileReasonSchema.optional().describe("Brief explanation for why this level and profile were chosen"),
  })
  .describe(RUN_PROFILE_DESCRIPTION);
