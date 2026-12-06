/**
 * Project tools: list, create, update and delete projects, including T3 host folder binding.
 */
import {
  CreateHostBoundProjectInputSchema,
  HostFolderPathSchema,
  IdSchema,
  NotFoundError,
  ProjectKeySchema,
  ProjectKindSchema,
  ProjectNameSchema,
  ProjectResourcesSchema,
  T3HostIdSchema,
  UpdateHostBoundProjectInputSchema,
  type Project,
} from "@bitig/core";
import { z } from "zod";
import { formatSuccessResult } from "../errors";
import { serializeProjectLink } from "../project-link";
import type { RegisterProjectHostFolderToolResult } from "../options";
import { runTool, type ToolArgs, type ToolContext, type ToolExtra } from "./context";
import { KEY_DESCRIPTION, RESOURCES_DESCRIPTION } from "./schemas";

const HOST_FOLDER_UNAVAILABLE = "T3 host folder registration is not available on this MCP server";

const listProjectsInput = {
  archived: z
    .boolean()
    .optional()
    .describe("false lists only active projects, true lists only archived projects; omit for all"),
};

function registerListProjects({ server, storage }: ToolContext): void {
  server.registerTool(
    "list_projects",
    {
      description: "List projects in Bitig storage, optionally filtered by archived status",
      inputSchema: listProjectsInput,
      annotations: { readOnlyHint: true },
    },
    (args, extra) =>
      runTool(async () => {
        const projects = await storage.getProjects({ signal: extra.signal });
        const matching =
          args.archived === undefined
            ? projects
            : projects.filter((project) => (project.archived === true) === args.archived);
        return formatSuccessResult(matching);
      }),
  );
}

const createProjectInput = {
  name: ProjectNameSchema,
  description: z.string().optional(),
  kind: ProjectKindSchema.optional(),
  resources: ProjectResourcesSchema.optional().describe(RESOURCES_DESCRIPTION),
  key: ProjectKeySchema.optional().describe(`${KEY_DESCRIPTION} Derived from the name when omitted.`),
  hostId: T3HostIdSchema.optional().describe(
    "Optional ID of the connected T3 Code host to bind the project to when workspaceRoot is provided.",
  ),
  workspaceRoot: HostFolderPathSchema.optional().describe(
    "Existing folder path on the selected T3 host (e.g. /var/www/my-project or ~/www/my-project) to register and link.",
  ),
};

async function createProject(
  { storage, options }: ToolContext,
  args: ToolArgs<typeof createProjectInput>,
  extra: ToolExtra,
) {
  const parsed = CreateHostBoundProjectInputSchema.parse(args);
  const { hostId, workspaceRoot, ...projectInput } = parsed;
  if (workspaceRoot !== undefined && !options?.registerProjectHostFolder) {
    throw new Error(HOST_FOLDER_UNAVAILABLE);
  }
  const project = await storage.createProject(projectInput, { signal: extra.signal });
  let registered: RegisterProjectHostFolderToolResult | undefined;
  if (workspaceRoot !== undefined && options?.registerProjectHostFolder) {
    try {
      registered = await options.registerProjectHostFolder({ projectId: project.id, workspaceRoot, hostId });
    } catch (err) {
      await storage.deleteProject(project.id, { signal: extra.signal }).catch(() => undefined);
      throw err;
    }
  }
  return formatSuccessResult({
    ...project,
    ...(registered ? { mapping: registered.mapping, created: registered.created } : {}),
    bitig_file_content: serializeProjectLink(project.id),
    instructions: "Save bitig_file_content into a '.bitig' file in your project workspace root.",
  });
}

function registerCreateProject(context: ToolContext): void {
  context.server.registerTool(
    "create_project",
    {
      description:
        "Create a new project, optionally bound to an existing folder on a selected T3 Code host. Returns project details and the .bitig link content to save in the workspace root.",
      inputSchema: createProjectInput,
    },
    (args, extra) => runTool(() => createProject(context, args, extra)),
  );
}

const updateProjectInput = {
  id: IdSchema,
  name: ProjectNameSchema.optional(),
  description: z.string().optional(),
  kind: ProjectKindSchema.optional(),
  resources: ProjectResourcesSchema.nullable()
    .optional()
    .describe(`${RESOURCES_DESCRIPTION} Replaces the whole list; null or [] removes it.`),
  key: ProjectKeySchema.optional().describe(
    `${KEY_DESCRIPTION} Changing it changes every task's code in the project.`,
  ),
  archived: z
    .boolean()
    .nullable()
    .optional()
    .describe("true archives the project; false or null recovers/unarchives it."),
  hostId: T3HostIdSchema.nullable()
    .optional()
    .describe(
      "Selected T3 host ID when attaching or reattaching workspaceRoot, or null to detach the project from its host.",
    ),
  workspaceRoot: HostFolderPathSchema.nullable()
    .optional()
    .describe(
      "Existing folder path on the selected T3 host to attach/reattach, or null to detach the project from its host without touching host files.",
    ),
  force: z
    .boolean()
    .optional()
    .describe(
      "Pass true when detaching (workspaceRoot: null) to forward force=true to t3_project_delete once Bitig verifies no sessions are active.",
    ),
};

type UpdateProjectPatch = Parameters<ToolContext["storage"]["updateProject"]>[1];

/** Applies the metadata patch, or reads the project when only the host binding changed. */
async function patchOrGetProject(
  { storage }: ToolContext,
  id: string,
  patch: UpdateProjectPatch,
  extra: ToolExtra,
): Promise<Project> {
  const hasPatch = Object.values(patch).some((value) => value !== undefined);
  const project = hasPatch
    ? await storage.updateProject(id, patch, { signal: extra.signal })
    : await storage.getProject(id, { signal: extra.signal });
  if (!project) throw new NotFoundError("project", id);
  return project;
}

async function updateProject(
  context: ToolContext,
  args: ToolArgs<typeof updateProjectInput>,
  extra: ToolExtra,
) {
  const { storage, options } = context;
  const { id, ...rawPatch } = args;
  const parsed = UpdateHostBoundProjectInputSchema.parse(rawPatch);
  const { hostId, workspaceRoot, force, ...projectPatch } = parsed;
  if (workspaceRoot === undefined && hostId === undefined) {
    return formatSuccessResult(await storage.updateProject(id, projectPatch, { signal: extra.signal }));
  }
  if (workspaceRoot === null || workspaceRoot === undefined) {
    if (!options?.unregisterProjectHostFolder) throw new Error(HOST_FOLDER_UNAVAILABLE);
    const detached = await options.unregisterProjectHostFolder({ projectId: id, force });
    const project = await patchOrGetProject(context, id, projectPatch, extra);
    return formatSuccessResult({ ...project, mapping: null, unregistered: detached.unregistered });
  }
  if (!options?.registerProjectHostFolder) throw new Error(HOST_FOLDER_UNAVAILABLE);
  const attached = await options.registerProjectHostFolder({
    projectId: id,
    workspaceRoot,
    hostId: hostId ?? undefined,
  });
  const project = await patchOrGetProject(context, id, projectPatch, extra);
  return formatSuccessResult({ ...project, mapping: attached.mapping, created: attached.created });
}

function registerUpdateProject(context: ToolContext): void {
  context.server.registerTool(
    "update_project",
    {
      description:
        "Update project metadata (name, description, kind, resources, key, archived), or attach/reattach/detach a T3 host folder (workspaceRoot, hostId, force)",
      inputSchema: updateProjectInput,
    },
    (args, extra) => runTool(() => updateProject(context, args, extra)),
  );
}

function registerDeleteProject({ server, storage }: ToolContext): void {
  server.registerTool(
    "delete_project",
    {
      description: "Permanently delete a project and all its tasks",
      annotations: { destructiveHint: true },
      inputSchema: { id: IdSchema },
    },
    (args, extra) =>
      runTool(async () => {
        await storage.deleteProject(args.id, { signal: extra.signal });
        return formatSuccessResult({ success: true, deletedProjectId: args.id });
      }),
  );
}

export function registerProjectTools(context: ToolContext): void {
  registerListProjects(context);
  registerCreateProject(context);
  registerUpdateProject(context);
  registerDeleteProject(context);
}
