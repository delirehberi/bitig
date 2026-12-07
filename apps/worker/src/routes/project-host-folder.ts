import { NotFoundError, type UpdateHostBoundProjectInputSchema } from "@bitig/core";
import type { Context } from "hono";
import type { z } from "zod";
import type { AppEnv } from "../index";
import { registerHostFolder, unregisterHostFolder } from "../t3/host-folders";
import { buildHostFolderDeps } from "./t3";

type HostBoundPatch = z.output<typeof UpdateHostBoundProjectInputSchema>;
type HostFolderFields = "hostId" | "workspaceRoot" | "force";

export type HostFolderPatch = Pick<HostBoundPatch, HostFolderFields> & {
  readonly projectPatch: Omit<HostBoundPatch, HostFolderFields>;
};

function requireProject<T>(project: T | null, id: string): T {
  if (!project) {
    throw new NotFoundError("project", id);
  }
  return project;
}

/** Attaches or detaches the project's host folder, applying any other project fields in the same request. */
export async function applyHostFolderPatch(
  c: Context<AppEnv>,
  id: string,
  { hostId, workspaceRoot, force, projectPatch }: HostFolderPatch,
) {
  const storage = c.get("storage");
  const hasProjectPatch = Object.values(projectPatch).some((value) => value !== undefined);
  if (workspaceRoot === null || workspaceRoot === undefined) {
    const detached = await unregisterHostFolder(buildHostFolderDeps(c), id, { force });
    const project = hasProjectPatch
      ? await storage.updateProject(id, projectPatch)
      : await storage.getProject(id);
    return { ...requireProject(project, id), mapping: null, unregistered: detached.unregistered };
  }
  const updatedProject = hasProjectPatch ? await storage.updateProject(id, projectPatch) : undefined;
  const attached = await registerHostFolder(
    buildHostFolderDeps(c),
    id,
    workspaceRoot,
    hostId ?? undefined,
  );
  const project = updatedProject ?? (await storage.getProject(id));
  return { ...requireProject(project, id), mapping: attached.mapping, created: attached.created };
}
