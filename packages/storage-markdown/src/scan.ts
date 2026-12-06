/** Directory traversal shared by the entity modules; call under the lock. */
import { throwIfAborted } from "@bitig/core";
import type { MarkdownContext, Signal } from "./context";
import { ROOT_PATH, isEntityId, projectDirPath } from "./layout";

export interface RecordDir<T> {
  readonly dir: string;
  readonly idFromFileName: (name: string) => string | null;
  readonly filePath: (id: string) => string;
  readonly decode: (id: string, text: string, filePath: string) => T;
}

/** IDs of every project directory in the data root. */
export async function listProjectIds(ctx: MarkdownContext, signal: Signal): Promise<string[]> {
  const entries = await ctx.fs.listDir(ROOT_PATH, { signal });
  return (entries ?? [])
    .filter((entry) => entry.kind === "directory" && isEntityId(entry.name))
    .map((entry) => entry.name);
}

/** IDs of the record files in `dir`; a missing directory holds none. */
export async function listFileIds(
  ctx: MarkdownContext,
  { dir, idFromFileName }: Pick<RecordDir<unknown>, "dir" | "idFromFileName">,
  signal: Signal,
): Promise<string[]> {
  const entries = await ctx.fs.listDir(dir, { signal });
  return (entries ?? []).flatMap((entry) => {
    if (entry.kind !== "file") return [];
    const id = idFromFileName(entry.name);
    return id === null ? [] : [id];
  });
}

/** Every record stored in one directory, unsorted. */
export async function readRecords<T>(ctx: MarkdownContext, source: RecordDir<T>, signal: Signal): Promise<T[]> {
  const records: T[] = [];
  for (const id of await listFileIds(ctx, source, signal)) {
    throwIfAborted(signal);
    const filePath = source.filePath(id);
    const text = await ctx.fs.readText(filePath, { signal });
    if (text !== null) records.push(source.decode(id, text, filePath));
  }
  return records;
}

export async function ensureDir(ctx: MarkdownContext, dir: string, signal: Signal): Promise<void> {
  if ((await ctx.fs.listDir(dir, { signal })) === null) await ctx.fs.makeDir(dir, { signal });
}

interface TaskDirSearch<T> {
  readonly taskIdFromDirName: (name: string) => string | null;
  readonly match: (projectId: string, taskId: string) => Promise<T | null>;
}

/** The first match among every project's per-task subdirectories of one kind. */
export async function findInTaskDirs<T>(
  ctx: MarkdownContext,
  { taskIdFromDirName, match }: TaskDirSearch<T>,
  signal: Signal,
): Promise<T | null> {
  for (const projectId of await listProjectIds(ctx, signal)) {
    const entries = await ctx.fs.listDir(projectDirPath(projectId), { signal });
    for (const entry of entries ?? []) {
      throwIfAborted(signal);
      const taskId = entry.kind === "directory" ? taskIdFromDirName(entry.name) : null;
      if (taskId === null) continue;
      const found = await match(projectId, taskId);
      if (found !== null) return found;
    }
  }
  return null;
}
