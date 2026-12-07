import type { Context } from "hono";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  PROJECT_MEMORY_ANCHORS_MAX,
  PROJECT_MEMORY_ANCHOR_MAX,
  PROJECT_MEMORY_HYBRID_MAX_LIMIT,
  PROJECT_MEMORY_QUERY_MAX,
  PROJECT_MEMORY_REFERENCE_MAX,
  PROJECT_MEMORY_TAGS_MAX,
  PROJECT_MEMORY_TAG_MAX,
  ProjectMemoryKindSchema,
  hasMinimumOrgRole,
  toProjectMemorySearchSummary,
} from "@bitig/core";
import { formatErrorResult, formatSuccessResult } from "@bitig/mcp-tools";
import { D1ProjectMemoryStore } from "@bitig/storage-d1";
import type { AppEnv } from "./app-env";
import { ForbiddenRoleError } from "./auth";
import { resolveMemoryMcpContext } from "./mcp-memory-context";
import {
  getProjectMemoryEntry,
  resolveProjectMemoryVectorBindings,
  searchProjectMemory,
} from "./project-memory/search";
import { upsertProjectMemoryVector } from "./project-memory/vector-index";

const OPTIONAL_RUN_ID = z
  .string()
  .min(1)
  .optional()
  .describe("Optional run ID when authenticating with an organisation token instead of a run token.");

const OPTIONAL_TASK_ID = z
  .string()
  .min(1)
  .optional()
  .describe(
    "Optional task ID or ticket code (e.g. BIT-233) when authenticating with an organisation token instead of a run token.",
  );

const ENTRY_ID = z.string().trim().min(1).max(PROJECT_MEMORY_REFERENCE_MAX);

/** Runs a tool body and turns any thrown error into an MCP error result. */
async function toolResult(body: () => Promise<unknown>) {
  try {
    return formatSuccessResult(await body());
  } catch (error) {
    return formatErrorResult(error);
  }
}

const SEARCH_INPUT = {
  query: z
    .string()
    .trim()
    .min(1)
    .max(PROJECT_MEMORY_QUERY_MAX)
    .describe("Search query: exact command, symbol, keyword, or paraphrased question."),
  kind: ProjectMemoryKindSchema.optional().describe("Optional memory kind filter."),
  tags: z
    .array(z.string().trim().min(1).max(PROJECT_MEMORY_TAG_MAX))
    .max(PROJECT_MEMORY_TAGS_MAX)
    .optional()
    .describe("Optional tags that every returned entry must have."),
  paths: z
    .array(z.string().trim().min(1).max(PROJECT_MEMORY_ANCHOR_MAX))
    .max(PROJECT_MEMORY_ANCHORS_MAX)
    .optional()
    .describe("Optional file paths or globs; returns entries anchored to any matching path."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(PROJECT_MEMORY_HYBRID_MAX_LIMIT)
    .optional()
    .describe("Maximum number of entries to return (default 10, max 50)."),
  runId: OPTIONAL_RUN_ID,
  taskId: OPTIONAL_TASK_ID,
};

function registerMemorySearch(server: McpServer, context: Context<AppEnv>): void {
  server.registerTool(
    "memory_search",
    {
      description:
        "Hybrid keyword (D1 FTS5) and semantic (Vectorize) search over the current project's memory, merged with reciprocal rank fusion. Always scoped to the current run or task's project and role; includes entry status so agents see entries marked needs_verify.",
      annotations: { readOnlyHint: true },
      inputSchema: SEARCH_INPUT,
    },
    (args, extra) =>
      toolResult(async () => {
        const { runId, taskId, ...search } = args;
        const scope = await resolveMemoryMcpContext(context, { runId, taskId }, extra.signal);
        const result = await searchProjectMemory(
          { store: new D1ProjectMemoryStore(context.env.DB), vectors: resolveProjectMemoryVectorBindings(context) },
          scope.projectId,
          search,
          { allowedRoleScopes: scope.allowedRoleScopes },
        );
        return { entries: result.entries.map(toProjectMemorySearchSummary) };
      }),
  );
}

function registerMemoryGet(server: McpServer, context: Context<AppEnv>): void {
  server.registerTool(
    "memory_get",
    {
      description:
        "Fetch one project memory entry in full by ID, including body, file anchors, status, and source metadata (sourceTaskId, sourceRoleId, sourceCommit). Always scoped to the current run or task's project and role.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        id: ENTRY_ID.describe("Project memory entry ID."),
        runId: OPTIONAL_RUN_ID,
        taskId: OPTIONAL_TASK_ID,
      },
    },
    (args, extra) =>
      toolResult(async () => {
        const { projectId, allowedRoleScopes } = await resolveMemoryMcpContext(context, args, extra.signal);
        const store = new D1ProjectMemoryStore(context.env.DB);
        return getProjectMemoryEntry({ store }, projectId, args.id, { allowedRoleScopes });
      }),
  );
}

function registerMemoryVerify(server: McpServer, context: Context<AppEnv>): void {
  server.registerTool(
    "memory_verify",
    {
      description:
        "Confirm a project memory entry you read still matches the code. Clears needs_verify and records verified_at. Only confirm what you checked in the code; if the code contradicts the entry, do not verify it: report the correction in learnings so the curator updates it.",
      inputSchema: {
        id: ENTRY_ID.describe("Project memory entry ID to mark verified."),
        runId: OPTIONAL_RUN_ID,
        taskId: OPTIONAL_TASK_ID,
      },
    },
    (args, extra) =>
      toolResult(async () => {
        const orgRole = context.get("orgRole");
        if (!orgRole || !hasMinimumOrgRole(orgRole, "editor")) {
          throw new ForbiddenRoleError("Forbidden: editor role required to verify project memory");
        }
        const { projectId, allowedRoleScopes } = await resolveMemoryMcpContext(context, args, extra.signal);
        const store = new D1ProjectMemoryStore(context.env.DB);
        // Reading through getProjectMemoryEntry applies the caller's role scope before any write.
        await getProjectMemoryEntry({ store }, projectId, args.id, { allowedRoleScopes });
        const entry = await store.markVerified(projectId, args.id);
        const vectors = resolveProjectMemoryVectorBindings(context);
        if (vectors) await upsertProjectMemoryVector(vectors, entry);
        return entry;
      }),
  );
}

export function registerProjectMemoryTools(server: McpServer, context: Context<AppEnv>): void {
  registerMemorySearch(server, context);
  registerMemoryGet(server, context);
  registerMemoryVerify(server, context);
}
