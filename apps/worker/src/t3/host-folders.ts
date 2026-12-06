import {
  type CreateProjectInput,
  type HostFolderCheckResult,
  isActiveAgentRunState,
  normalizeHostFolderPath,
  NotFoundError,
  type Project,
  ProjectBusyError,
  type StorageProvider,
  type T3ProjectMapping,
  type T3RemoteProject,
} from "@bitig/core";
import type { T3ConnectionRecord, T3D1Store } from "@bitig/storage-d1";
import { T3_PROJECT_OPERATION_TIMEOUT_MS, type T3CallOptions, type T3McpClient } from "./client";
import { resolveActiveT3ConnectionAndClient } from "./service";
import { HostFolderError, toHostFolderError } from "./host-folder-error";

/**
 * Host project operations (#BIT-148, #BIT-147, #BIT-151): check a folder on the selected T3 host,
 * register it as a T3 project and link it to a Bitig project (including atomically on project
 * creation), or unregister/detach it. Bitig never creates, moves or deletes files on the host:
 * registering fails for a missing folder, and T3 keeps the folder on disk when a project is
 * unregistered.
 */

const HTTP_UNPROCESSABLE = 422;
const HTTP_CONFLICT = 409;

export { HostFolderError, type HostFolderErrorCode } from "./host-folder-error";

export interface HostFolderDeps {
  readonly store: T3D1Store;
  readonly storage: StorageProvider;
  readonly encryptionKey: string;
  readonly fetchFn?: typeof fetch | undefined;
  /** Cancels the T3 calls, e.g. when the browser request is aborted. */
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface RegisterHostFolderResult {
  readonly mapping: T3ProjectMapping;
  /** True when this call registered the folder in T3; false when it reused an existing registration. */
  readonly created: boolean;
}

export interface CreateProjectFromHostFolderResult {
  readonly project: Project;
  readonly mapping: T3ProjectMapping;
  /** True when this call registered the folder in T3; false when it reused an existing registration. */
  readonly created: boolean;
}

export interface UnregisterHostFolderResult {
  /** False when the project had no T3 mapping, so there was nothing to unregister. */
  readonly unregistered: boolean;
}

function callOptions(deps: HostFolderDeps): T3CallOptions {
  return {
    signal: deps.signal,
    timeoutMs: deps.timeoutMs ?? T3_PROJECT_OPERATION_TIMEOUT_MS,
  };
}

function sameHostId(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return true;
  return a === b;
}

function findProjectAtPath(projects: readonly T3RemoteProject[], workspaceRoot: string): T3RemoteProject | undefined {
  return projects.find(
    (project) =>
      project.workspaceRoot !== undefined && normalizeHostFolderPath(project.workspaceRoot) === workspaceRoot,
  );
}

async function requireProject(storage: StorageProvider, projectId: string): Promise<{ id: string; name: string }> {
  const project = await storage.getProject(projectId);
  if (!project) {
    throw new NotFoundError("project", projectId);
  }
  return project;
}

async function describeProject(storage: StorageProvider, projectId: string): Promise<string> {
  const project = await storage.getProject(projectId);
  return project ? `"${project.name}"` : "another Bitig project";
}

async function connect(
  deps: HostFolderDeps,
  hostId?: string,
): Promise<{ connection: T3ConnectionRecord; client: T3McpClient }> {
  return resolveActiveT3ConnectionAndClient({
    store: deps.store,
    encryptionKey: deps.encryptionKey,
    hostId,
    fetchFn: deps.fetchFn,
  });
}

/**
 * Reports whether a folder is already registered in T3 on the selected host and which Bitig project
 * uses it. T3 has no tool that only checks whether a folder exists, so for an unregistered folder
 * this cannot say whether it exists; registering it does (T3 fails for a missing folder).
 *
 * Paths are compared as written: `~/www/app` and `/home/dev/www/app` are not matched, because
 * Bitig cannot know the host user's home directory.
 */
export async function checkHostFolder(
  deps: HostFolderDeps,
  workspaceRoot: string,
  hostId?: string,
): Promise<HostFolderCheckResult> {
  const { connection, client } = await connect(deps, hostId);
  let projects: T3RemoteProject[];
  try {
    projects = await client.listAllProjects(callOptions(deps));
  } catch (err) {
    throw toHostFolderError(err, "list its projects");
  }
  const t3Project = findProjectAtPath(projects, workspaceRoot);
  if (!t3Project) {
    return {
      ...(hostId ? { hostId: connection.id } : {}),
      workspaceRoot,
    };
  }
  const mappings = await deps.store.listProjectMappings();
  const mapped = mappings.find(
    (mapping) => sameHostId(mapping.hostId, connection.id) && mapping.t3ProjectId === t3Project.id,
  );
  return {
    ...(hostId ? { hostId: connection.id } : {}),
    workspaceRoot,
    t3Project: { id: t3Project.id, title: t3Project.title },
    ...(mapped ? { mappedProjectId: mapped.projectId } : {}),
  };
}

interface FolderLink {
  readonly projectId: string;
  readonly hostId: string;
  readonly workspaceRoot: string;
}

/** Confirms the project's link to the folder. Refused when the project is linked to another T3 project. */
async function confirmLink(
  store: T3D1Store,
  existing: T3ProjectMapping,
  link: FolderLink,
  atPath: T3RemoteProject | undefined,
): Promise<T3ProjectMapping> {
  const { t3ProjectId, t3ProjectTitle } = existing;
  if (!sameHostId(existing.hostId, link.hostId) || atPath?.id !== t3ProjectId) {
    throw new HostFolderError(
      "project_already_mapped",
      HTTP_CONFLICT,
      `This project is already linked to the T3 project "${t3ProjectTitle}". Unregister or unlink it first.`,
    );
  }
  const isUnchanged = existing.hostId === link.hostId && existing.workspaceRoot === link.workspaceRoot;
  return isUnchanged ? existing : store.upsertProjectMapping({ ...link, t3ProjectId, t3ProjectTitle });
}

async function assertNotLinkedElsewhere(
  deps: HostFolderDeps,
  mappings: readonly T3ProjectMapping[],
  { hostId, workspaceRoot }: FolderLink,
  t3ProjectId: string,
): Promise<void> {
  const other = mappings.find(
    (mapping) => sameHostId(mapping.hostId, hostId) && mapping.t3ProjectId === t3ProjectId,
  );
  if (!other) return;
  throw new HostFolderError(
    "folder_mapped_to_other_project",
    HTTP_CONFLICT,
    `${workspaceRoot} is already registered in T3 and linked to ${await describeProject(deps.storage, other.projectId)}. Choose another folder, or unlink that project first.`,
  );
}

async function registerInT3(
  client: T3McpClient,
  title: string,
  workspaceRoot: string,
  options: T3CallOptions,
): Promise<T3RemoteProject> {
  try {
    return await client.registerProject({ title, workspaceRoot }, options);
  } catch (err) {
    const mapped = toHostFolderError(err, `register ${workspaceRoot}`);
    if (!(mapped instanceof HostFolderError) || mapped.code !== "t3_rejected") throw mapped;
    // The folder was not registered when we listed projects, so T3 rejected it for another
    // reason: most often a missing folder, or a `~/` spelling of a folder that T3 lists by
    // its absolute path.
    throw new HostFolderError(
      "t3_rejected",
      HTTP_UNPROCESSABLE,
      `${mapped.message.replace(/\.$/u, "")}. Check that the folder exists on the host (Bitig never creates it). If it is already registered in T3 under its absolute path, enter that path instead.`,
    );
  }
}

/**
 * Registers `workspaceRoot` as a T3 project on the selected host and links it to the Bitig project.
 * Retries are idempotent: when the folder is already registered in T3 on that host and not linked
 * elsewhere (e.g. an earlier attempt registered it but failed before saving the link), the existing
 * T3 project is linked instead of registering it again, so no duplicate T3 project or mapping is made.
 */
export async function registerHostFolder(
  deps: HostFolderDeps,
  projectId: string,
  workspaceRoot: string,
  hostId?: string,
): Promise<RegisterHostFolderResult> {
  const project = await requireProject(deps.storage, projectId);
  const { connection, client } = await connect(deps, hostId);
  const options = callOptions(deps);
  const link: FolderLink = { projectId, hostId: connection.id, workspaceRoot };

  let projects: T3RemoteProject[];
  try {
    projects = await client.listAllProjects(options);
  } catch (err) {
    throw toHostFolderError(err, `check whether ${workspaceRoot} is registered`);
  }
  const atPath = findProjectAtPath(projects, workspaceRoot);
  const [existing, mappings] = await Promise.all([
    deps.store.getProjectMapping(projectId),
    deps.store.listProjectMappings(),
  ]);
  if (existing) return { mapping: await confirmLink(deps.store, existing, link, atPath), created: false };
  if (atPath) await assertNotLinkedElsewhere(deps, mappings, link, atPath.id);

  const t3Project = atPath ?? (await registerInT3(client, project.name, workspaceRoot, options));
  const mapping = await deps.store.upsertProjectMapping({
    ...link,
    t3ProjectId: t3Project.id,
    t3ProjectTitle: t3Project.title,
  });
  return { mapping, created: !atPath };
}

/**
 * Creates a Bitig project and binds it to an existing folder on the selected T3 host (#BIT-151).
 * If registering or linking the host folder fails, the newly created Bitig project is rolled back
 * so retries never fail on a duplicate project key or leave an unmapped project behind.
 */
export async function createProjectFromHostFolder(
  deps: HostFolderDeps,
  input: CreateProjectInput,
  folder: { readonly workspaceRoot: string; readonly hostId?: string | undefined },
): Promise<CreateProjectFromHostFolderResult> {
  const project = await deps.storage.createProject(input, deps.signal ? { signal: deps.signal } : undefined);
  try {
    const registered = await registerHostFolder(deps, project.id, folder.workspaceRoot, folder.hostId);
    return {
      project,
      mapping: registered.mapping,
      created: registered.created,
    };
  } catch (err) {
    await deps.storage.deleteProject(project.id).catch((cleanupErr: unknown) => {
      console.error("could not roll back project after failed host folder registration", cleanupErr);
    });
    throw err;
  }
}

/** Refused when another Bitig project is linked to the same T3 project on the host. */
async function assertNotShared(deps: HostFolderDeps, mapping: T3ProjectMapping): Promise<void> {
  const { projectId } = mapping;
  const mappings = await deps.store.listProjectMappings();
  const shared = mappings.find(
    (other) =>
      other.projectId !== projectId &&
      sameHostId(other.hostId, mapping.hostId) &&
      other.t3ProjectId === mapping.t3ProjectId,
  );
  if (shared) {
    throw new HostFolderError(
      "t3_project_shared",
      HTTP_CONFLICT,
      `The T3 project "${mapping.t3ProjectTitle}" is also linked to ${await describeProject(deps.storage, shared.projectId)}. Unlink this project instead of unregistering the folder.`,
    );
  }
}

async function assertNoActiveSessions(store: T3D1Store, mapping: T3ProjectMapping): Promise<void> {
  const [runs, threads] = await Promise.all([store.listAgentRuns(), store.listProjectThreads(mapping.projectId)]);
  const activeSessions =
    runs.filter(
      (run) =>
        sameHostId(run.hostId, mapping.hostId) &&
        run.t3ProjectId === mapping.t3ProjectId &&
        isActiveAgentRunState(run.state),
    ).length + threads.filter((thread) => isActiveAgentRunState(thread.state)).length;
  if (activeSessions > 0) {
    throw new HostFolderError(
      "project_busy",
      HTTP_CONFLICT,
      `This project has ${String(activeSessions)} active T3 session(s). Stop them before unregistering the folder.`,
    );
  }
}

/**
 * Unregisters the Bitig project's T3 project on its mapped host and removes the link. T3 keeps the
 * folder on disk, and Bitig never touches host files. Refused while the project has active T3
 * sessions, or when another Bitig project is linked to the same T3 project on that host.
 */
export async function unregisterHostFolder(
  deps: HostFolderDeps,
  projectId: string,
  input: { readonly force?: boolean | undefined },
): Promise<UnregisterHostFolderResult> {
  await requireProject(deps.storage, projectId);
  const mapping = await deps.store.getProjectMapping(projectId);
  if (!mapping) {
    return { unregistered: false };
  }
  try {
    await deps.store.assertProjectIdle(projectId);
  } catch (err) {
    if (err instanceof ProjectBusyError) {
      throw new HostFolderError("project_busy", HTTP_CONFLICT, err.message);
    }
    throw err;
  }

  await assertNotShared(deps, mapping);
  await assertNoActiveSessions(deps.store, mapping);

  const { client } = await connect(deps, mapping.hostId);
  const options = callOptions(deps);
  try {
    // A project already removed in T3 (by hand, or by an earlier attempt that failed before
    // unlinking) only needs its link removed.
    const projects = await client.listAllProjects(options);
    if (projects.some((project) => project.id === mapping.t3ProjectId)) {
      await client.unregisterProject(mapping.t3ProjectId, { force: input.force }, options);
    }
  } catch (err) {
    throw toHostFolderError(err, `unregister the T3 project "${mapping.t3ProjectTitle}"`);
  }

  await deps.store.deleteProjectMapping(projectId);
  return { unregistered: true };
}
