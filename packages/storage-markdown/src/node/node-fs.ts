/**
 * Node.js filesystem implementation of FileSystemPort.
 *
 * Enforces:
 * - Root path containment check (no directory traversal).
 * - Directory mode 0700, file mode 0600.
 * - Atomic write via temporary sibling file + rename.
 * - Max read bytes guard.
 * - Handling and conversion of Node IO errors to StorageError.
 */
import { StorageError, throwIfAborted } from "@bitig/core";
import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import * as path from "node:path";
import {
  MAX_READ_BYTES,
  type DirEntry,
  type DirEntryKind,
  type FileSystemPort,
  type FsOptions,
} from "../fs/port";

const DIR_MODE = 0o700;
const FILE_MODE = 0o600;

export interface NodeFileSystemOptions {
  /** Absolute path to the data directory. */
  readonly rootDir: string;
}

function isMissing(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT";
}

function ioError(action: string, relPath: string, err: unknown): StorageError {
  return new StorageError("io", `Failed to ${action}: ${err instanceof Error ? err.message : String(err)}`, {
    location: relPath,
    cause: err,
  });
}

/** Rejects symlinks, non-regular files and files over the read limit. */
async function assertReadableFile(target: string, relPath: string): Promise<void> {
  const stat = await fs.lstat(target);
  if (stat.isSymbolicLink()) {
    throw new StorageError("corrupt", "Symbolic link encountered", { location: relPath });
  }
  if (!stat.isFile()) {
    throw new StorageError("io", "Target is not a regular file", { location: relPath });
  }
  if (stat.size > MAX_READ_BYTES) {
    throw new StorageError("corrupt", `File exceeds max size (${String(MAX_READ_BYTES)} bytes)`, { location: relPath });
  }
}

function entryKind(entry: { isFile(): boolean; isDirectory(): boolean }): DirEntryKind {
  if (entry.isFile()) return "file";
  return entry.isDirectory() ? "directory" : "other";
}

export class NodeFileSystem implements FileSystemPort {
  readonly #rootDir: string;

  constructor(opts: NodeFileSystemOptions) {
    this.#rootDir = path.resolve(opts.rootDir);
  }

  get rootDir(): string {
    return this.#rootDir;
  }

  #resolvePath(relPath: string): string {
    const normalized = path.normalize(relPath);
    if (path.isAbsolute(normalized) || normalized.startsWith("..") || normalized === "..") {
      throw new StorageError("io", "Path traversal or absolute path rejected", { location: relPath });
    }
    const resolved = path.resolve(this.#rootDir, normalized);
    if (resolved !== this.#rootDir && !resolved.startsWith(this.#rootDir + path.sep)) {
      throw new StorageError("io", "Path escapes root directory", { location: relPath });
    }
    return resolved;
  }

  async readText(relPath: string, opts?: FsOptions): Promise<string | null> {
    throwIfAborted(opts?.signal);
    const target = this.#resolvePath(relPath);
    try {
      await assertReadableFile(target, relPath);
      throwIfAborted(opts?.signal);
      return await fs.readFile(target, { encoding: "utf8" });
    } catch (err: unknown) {
      if (err instanceof StorageError) throw err;
      if (isMissing(err)) return null;
      throw ioError("read file", relPath, err);
    }
  }

  async writeTextAtomic(relPath: string, content: string, opts?: FsOptions): Promise<void> {
    throwIfAborted(opts?.signal);
    const target = this.#resolvePath(relPath);
    const dir = path.dirname(target);
    const tmpName = `.tmp-${randomBytes(8).toString("hex")}`;
    const tmpPath = path.join(dir, tmpName);

    try {
      // Ensure parent directory exists
      await fs.mkdir(dir, { recursive: true, mode: DIR_MODE });
      throwIfAborted(opts?.signal);

      // Write temp file with private mode
      await fs.writeFile(tmpPath, content, { encoding: "utf8", mode: FILE_MODE });
      throwIfAborted(opts?.signal);

      // Atomic rename
      await fs.rename(tmpPath, target);
    } catch (err: unknown) {
      // Clean up tmp file on failure if possible
      try {
        await fs.unlink(tmpPath);
      } catch {
        // ignore cleanup error
      }
      if (err instanceof StorageError) throw err;
      throw ioError("write file atomically", relPath, err);
    }
  }

  async readBytes(relPath: string, opts?: FsOptions): Promise<Uint8Array | null> {
    throwIfAborted(opts?.signal);
    const target = this.#resolvePath(relPath);
    try {
      await assertReadableFile(target, relPath);
      throwIfAborted(opts?.signal);
      const buffer = await fs.readFile(target);
      return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    } catch (err: unknown) {
      if (err instanceof StorageError) throw err;
      if (isMissing(err)) return null;
      throw ioError("read file", relPath, err);
    }
  }

  async writeBytesAtomic(relPath: string, content: Uint8Array, opts?: FsOptions): Promise<void> {
    throwIfAborted(opts?.signal);
    const target = this.#resolvePath(relPath);
    const dir = path.dirname(target);
    const tmpName = `.tmp-${randomBytes(8).toString("hex")}`;
    const tmpPath = path.join(dir, tmpName);

    try {
      await fs.mkdir(dir, { recursive: true, mode: DIR_MODE });
      throwIfAborted(opts?.signal);

      await fs.writeFile(tmpPath, content, { mode: FILE_MODE });
      throwIfAborted(opts?.signal);

      await fs.rename(tmpPath, target);
    } catch (err: unknown) {
      try {
        await fs.unlink(tmpPath);
      } catch {
        // ignore cleanup error
      }
      if (err instanceof StorageError) throw err;
      throw ioError("write file atomically", relPath, err);
    }
  }

  async listDir(relPath: string, opts?: FsOptions): Promise<DirEntry[] | null> {
    throwIfAborted(opts?.signal);
    const target = this.#resolvePath(relPath);
    try {
      const entries = await fs.readdir(target, { withFileTypes: true });
      return entries.map((entry) => ({ name: entry.name, kind: entryKind(entry) }));
    } catch (err: unknown) {
      if (isMissing(err)) return null;
      throw ioError("list directory", relPath, err);
    }
  }

  async makeDir(relPath: string, opts?: FsOptions): Promise<void> {
    throwIfAborted(opts?.signal);
    const target = this.#resolvePath(relPath);
    try {
      await fs.mkdir(target, { mode: DIR_MODE });
    } catch (err: unknown) {
      throw ioError("create directory", relPath, err);
    }
  }

  async removeFile(relPath: string, opts?: FsOptions): Promise<void> {
    throwIfAborted(opts?.signal);
    const target = this.#resolvePath(relPath);
    try {
      await fs.unlink(target);
    } catch (err: unknown) {
      if (isMissing(err)) return;
      throw ioError("remove file", relPath, err);
    }
  }

  async removeDir(relPath: string, opts?: FsOptions): Promise<void> {
    throwIfAborted(opts?.signal);
    const target = this.#resolvePath(relPath);
    try {
      await fs.rm(target, { recursive: true, force: true });
    } catch (err: unknown) {
      throw ioError("remove directory", relPath, err);
    }
  }

  async fileExists(relPath: string, opts?: FsOptions): Promise<boolean> {
    throwIfAborted(opts?.signal);
    const target = this.#resolvePath(relPath);
    try {
      const stat = await fs.lstat(target);
      return stat.isFile();
    } catch {
      return false;
    }
  }
}

