import type { Context } from "hono";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  NotFoundError,
  PROJECT_MEMORY_ANCHORS_MAX,
  PROJECT_MEMORY_ANCHOR_MAX,
  PROJECT_MEMORY_HYBRID_MAX_LIMIT,
  PROJECT_MEMORY_QUERY_MAX,
  PROJECT_MEMORY_REFERENCE_MAX,
  PROJECT_MEMORY_TAGS_MAX,
  PROJECT_MEMORY_TAG_MAX,
  ProjectMemoryKindSchema,
  ValidationError,
  hasMinimumOrgRole,
  resolveTaskRef,
  toProjectMemorySearchSummary,
} from "@bitig/core";
import { formatErrorResult, formatSuccessResult } from "@bitig/mcp-tools";
import { D1OrgRoleStore, D1ProjectMemoryStore } from "@bitig/storage-d1";
import type { AppEnv } from "./app-env";
import { ForbiddenRoleError } from "./auth";
import { loadMcpAgentRun } from "./mcp-run-token";
import { loadRunRole } from "./org-roles";
import {
  getProjectMemoryEntry,
  resolveProjectMemoryVectorBindings,
  searchProjectMemory,
} from "./project-memory/search";
import { upsertProjectMemoryVector } from "./project-memory/vector-index";

interface MemoryContextRefs {
  readonly runId?: string | undefined;
  readonly taskId?: string | undefined;
}

interface ResolvedMemoryMcpContext {
  readonly projectId: string;
  readonly allowedRoleScopes?: readonly string[] | undefined;
}

const OPTIONAL_RUN_ID = z
  .string()
  .min(1)
  .optional()
  .describe("Optional run ID when authenticating with an organisation token instead of a run token.");

const OPTIONAL_TASK_ID = z
  .string()
  .min(1)
  .optional()
  .describe("Optional task ID or ticket code (e.g. BIT-233) when authenticating with an organisation token instead of a run token.");

async function resolveMemoryMcpContext(
  context: Context<AppEnv>,
  refs: MemoryContextRefs,
  signal: AbortSignal,
): Promise<ResolvedMemoryMcpContext> {
  const orgId = context.get("orgId");
  const orgRole = context.get("orgRole");
  if (!orgId || !orgRole || !hasMinimumOrgRole(orgRole, "viewer")) {
    throw new ForbiddenRoleError("Forbidden: viewer role and organisation context required to read project memory");
  }

  const storage = context.get("storage");
  const authenticatedRun = context.get("agentRun");
  let projectId: string;
  let roleId: string | undefined;

  if (authenticatedRun) {
    if (refs.runId !== undefined && refs.runId !== authenticatedRun.id) {
      throw new ForbiddenRoleError("Supplied runId does not match the authenticated run");
    }
    const runTask = await storage.getTask(authenticatedRun.taskId, { signal });
    if (!runTask) {
      throw new NotFoundError("task", authenticatedRun.taskId);
    }
    if (refs.taskId !== undefined) {
      const requestedTaskId = await resolveTaskRef(storage, refs.taskId, { signal });
      const requestedTask = await storage.getTask(requestedTaskId, { signal });
      if (requestedTask?.projectId !== runTask.projectId) {
        throw new ForbiddenRoleError("Cannot access project memory outside the current run's project");
      }
    }
    projectId = runTask.projectId;
    roleId = authenticatedRun.roleId;
  } else if (refs.runId !== undefined) {
    const run = await loadMcpAgentRun(context.env.DB, { orgId, runId: refs.runId });
    if (!run) {
      throw new NotFoundError("task", refs.runId);
    }
    const runTask = await storage.getTask(run.taskId, { signal });
    if (!runTask) {
      throw new NotFoundError("task", run.taskId);
    }
    if (refs.taskId !== undefined) {
      const requestedTaskId = await resolveTaskRef(storage, refs.taskId, { signal });
      const requestedTask = await storage.getTask(requestedTaskId, { signal });
      if (requestedTask?.projectId !== runTask.projectId) {
        throw new ForbiddenRoleError("Cannot access project memory outside the specified run's project");
      }
    }
    projectId = runTask.projectId;
    roleId = run.roleId;
  } else if (refs.taskId !== undefined) {
    const resolvedTaskId = await resolveTaskRef(storage, refs.taskId, { signal });
    const task = await storage.getTask(resolvedTaskId, { signal });
    if (!task) {
      throw new NotFoundError("task", refs.taskId);
    }
    projectId = task.projectId;
    roleId = task.roleId;
  } else {
    throw new ValidationError("project memory context", [
      {
        code: "custom",
        path: ["taskId"],
        message: "Project memory requires an active run or task context: authenticate with a run token or pass runId or taskId.",
      },
    ]);
  }

  if (!roleId) {
    return { projectId };
  }

  const runRole = await loadRunRole(new D1OrgRoleStore(context.env.DB, orgId), orgId, roleId, Date.now());
  if (!runRole) {
    throw new ForbiddenRoleError(`Role "${roleId}" could not be resolved for project memory access`);
  }
  return {
    projectId,
    allowedRoleScopes: [runRole.slug, runRole.templateId],
  };
}

export function registerProjectMemoryTools(server: McpServer, context: Context<AppEnv>): void {
  server.registerTool(
    "memory_search",
    {
      description:
        "Hybrid keyword (D1 FTS5) and semantic (Vectorize) search over the current project's memory, merged with reciprocal rank fusion. Always scoped to the current run or task's project and role; includes entry status so agents see entries marked needs_verify.",
      annotations: { readOnlyHint: true },
      inputSchema: {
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
      },
    },
    async (args, extra) => {
      try {
        const { projectId, allowedRoleScopes } = await resolveMemoryMcpContext(
          context,
          { runId: args.runId, taskId: args.taskId },
          extra.signal,
        );
        const result = await searchProjectMemory(
          {
            store: new D1ProjectMemoryStore(context.env.DB),
            vectors: resolveProjectMemoryVectorBindings(context),
          },
          projectId,
          {
            query: args.query,
            ...(args.kind !== undefined ? { kind: args.kind } : {}),
            ...(args.tags !== undefined ? { tags: args.tags } : {}),
            ...(args.paths !== undefined ? { paths: args.paths } : {}),
            ...(args.limit !== undefined ? { limit: args.limit } : {}),
          },
          { allowedRoleScopes },
        );
        return formatSuccessResult({
          entries: result.entries.map(toProjectMemorySearchSummary),
        });
      } catch (error) {
        return formatErrorResult(error);
      }
    },
  );

  server.registerTool(
    "memory_get",
    {
      description:
        "Fetch one project memory entry in full by ID, including body, file anchors, status, and source metadata (sourceTaskId, sourceRoleId, sourceCommit). Always scoped to the current run or task's project and role.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        id: z
          .string()
          .trim()
          .min(1)
          .max(PROJECT_MEMORY_REFERENCE_MAX)
          .describe("Project memory entry ID."),
        runId: OPTIONAL_RUN_ID,
        taskId: OPTIONAL_TASK_ID,
      },
    },
    async (args, extra) => {
      try {
        const { projectId, allowedRoleScopes } = await resolveMemoryMcpContext(
          context,
          { runId: args.runId, taskId: args.taskId },
          extra.signal,
        );
        const entry = await getProjectMemoryEntry(
          { store: new D1ProjectMemoryStore(context.env.DB) },
          projectId,
          args.id,
          { allowedRoleScopes },
        );
        return formatSuccessResult(entry);
      } catch (error) {
        return formatErrorResult(error);
      }
    },
  );

  server.registerTool(
    "memory_verify",
    {
      description:
        "Confirm a project memory entry you read still matches the code. Clears needs_verify and records verified_at. Only confirm what you checked in the code; if the code contradicts the entry, do not verify it: report the correction in learnings so the curator updates it.",
      inputSchema: {
        id: z
          .string()
          .trim()
          .min(1)
          .max(PROJECT_MEMORY_REFERENCE_MAX)
          .describe("Project memory entry ID to mark verified."),
        runId: OPTIONAL_RUN_ID,
        taskId: OPTIONAL_TASK_ID,
      },
    },
    async (args, extra) => {
      try {
        const orgRole = context.get("orgRole");
        if (!orgRole || !hasMinimumOrgRole(orgRole, "editor")) {
          throw new ForbiddenRoleError("Forbidden: editor role required to verify project memory");
        }
        const { projectId, allowedRoleScopes } = await resolveMemoryMcpContext(
          context,
          { runId: args.runId, taskId: args.taskId },
          extra.signal,
        );
        const store = new D1ProjectMemoryStore(context.env.DB);
        // Reading through getProjectMemoryEntry applies the caller's role scope before any write.
        await getProjectMemoryEntry({ store }, projectId, args.id, { allowedRoleScopes });
        const entry = await store.markVerified(projectId, args.id);
        const vectors = resolveProjectMemoryVectorBindings(context);
        if (vectors) await upsertProjectMemoryVector(vectors, entry);
        return formatSuccessResult(entry);
      } catch (error) {
        return formatErrorResult(error);
      }
    },
  );
}
