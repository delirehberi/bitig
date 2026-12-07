import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { DirEntry, FileSystemPort } from "@bitig/storage-markdown";
import { MarkdownStorage } from "@bitig/storage-markdown";
import { D1Storage } from "./d1-storage";
import { ROUNDTRIP_SCHEMA } from "./test-helpers/roundtrip-schema";

class MemoryFileSystem implements FileSystemPort {
  private readonly files = new Map<string, string>();
  private readonly bytes = new Map<string, Uint8Array>();
  private readonly dirs = new Set<string>([""]);

  readText(path: string): Promise<string | null> {
    return Promise.resolve(this.files.get(path) ?? null);
  }

  writeTextAtomic(path: string, content: string): Promise<void> {
    this.files.set(path, content);
    return Promise.resolve();
  }

  readBytes(path: string): Promise<Uint8Array | null> {
    const raw = this.bytes.get(path);
    return Promise.resolve(raw ? new Uint8Array(raw) : null);
  }

  writeBytesAtomic(path: string, content: Uint8Array): Promise<void> {
    this.bytes.set(path, new Uint8Array(content));
    return Promise.resolve();
  }

  listDir(path: string): Promise<DirEntry[] | null> {
    if (!this.dirs.has(path) && path !== "") return Promise.resolve(null);
    const prefix = path === "" ? "" : `${path}/`;
    const entries = new Map<string, DirEntry>();

    for (const name of this.childDirectories(path, prefix)) {
      entries.set(name, { name, kind: "directory" });
    }
    for (const file of [...this.files.keys(), ...this.bytes.keys()]) {
      const rest = file.slice(prefix.length);
      if (file.startsWith(prefix) && !rest.includes("/")) entries.set(rest, { name: rest, kind: "file" });
    }
    return Promise.resolve([...entries.values()]);
  }

  private childDirectories(path: string, prefix: string): string[] {
    const nested = [...this.dirs].filter((dir) => dir !== path && dir.startsWith(prefix));
    return nested.map((dir) => dir.slice(prefix.length).split("/")[0] ?? "").filter((name) => name !== "");
  }

  makeDir(path: string): Promise<void> {
    this.dirs.add(path);
    return Promise.resolve();
  }

  removeFile(path: string): Promise<void> {
    this.files.delete(path);
    this.bytes.delete(path);
    return Promise.resolve();
  }

  removeDir(path: string): Promise<void> {
    this.dirs.delete(path);
    const prefix = `${path}/`;
    for (const key of [...this.files.keys()]) {
      if (key.startsWith(prefix)) this.files.delete(key);
    }
    for (const key of [...this.bytes.keys()]) {
      if (key.startsWith(prefix)) this.bytes.delete(key);
    }
    for (const key of [...this.dirs]) {
      if (key.startsWith(prefix)) this.dirs.delete(key);
    }
    return Promise.resolve();
  }

  fileExists(path: string): Promise<boolean> {
    return Promise.resolve(this.files.has(path) || this.bytes.has(path));
  }
}

async function resetDb(): Promise<void> {
  await env.DB.batch(ROUNDTRIP_SCHEMA.map((sql) => env.DB.prepare(sql)));
}

describe("Cross-Mode Round-Trip Interoperability", () => {
  it("round-trips a project and diverse tasks across Markdown -> D1 -> Markdown without data loss", async () => {
    await resetDb();

    // 1. Initialize source Markdown storage
    const markdownFs = new MemoryFileSystem();
    const markdownStorage = new MarkdownStorage({ fs: markdownFs });

    // 2. Initialize D1 storage
    const d1Storage = new D1Storage(env.DB);

    // 3. Create rich source project in Markdown storage
    const project = await markdownStorage.createProject({
      name: "Cross-Mode Interop Project",
      kind: "open_source",
      description: "Testing lossless roundtrip across Markdown and D1",
      resources: [
        { type: "repository", label: "Code", url: "https://github.com/acme/interop" },
        { type: "issue_tracker", label: "Jira: INT", url: "https://acme.atlassian.net/browse/INT" },
      ],
    });

    const task1 = await markdownStorage.saveTask({
      projectId: project.id,
      title: "Public Urgent Bug",
      description: "Must be fixed ASAP with public visibility",
      status: "in_progress",
      priority: "urgent",
      dueDate: "2026-12-31",
      labels: ["security", "urgent"],
      order: 10,
      isPublic: true,
      checklist: [
        { text: "Reproduce", done: true },
        { text: "Patch", done: false },
      ],
    });

    const task2 = await markdownStorage.saveTask({
      projectId: project.id,
      title: "Private Confidential Feature",
      description: "Private task content",
      status: "todo",
      priority: "high",
      labels: ["confidential"],
      order: 20,
      isPublic: false,
      checklist: [{ text: "Private subtask", done: false }],
    });

    const task3 = await markdownStorage.saveTask({
      projectId: project.id,
      title: "Completed Maintenance",
      description: "Already finished task",
      status: "done",
      priority: "trivial",
      isPublic: true,
    });

    const task4 = await markdownStorage.saveTask({
      projectId: project.id,
      title: "Archived Legacy Task",
      description: "Archived item without priority or labels",
      status: "archived",
      isPublic: false,
    });

    // Step A: Export bundle from Markdown storage
    const markdownBundle = await markdownStorage.exportProject(project.id);
    expect(markdownBundle.version).toBe(1);
    expect(markdownBundle.project).toEqual(project);
    expect(markdownBundle.tasks).toEqual([task1, task2, task3, task4]);

    // Step B: Import into D1 storage
    const d1Project = await d1Storage.importProject(markdownBundle);
    expect(d1Project).toEqual(project);

    // Export bundle from D1 storage
    const d1Bundle = await d1Storage.exportProject(project.id);
    expect(d1Bundle.project).toEqual(project);
    expect(d1Bundle.tasks).toEqual([task1, task2, task3, task4]);

    // Step C: Import back into a fresh, completely separate Markdown storage instance
    const freshMarkdownFs = new MemoryFileSystem();
    const freshMarkdownStorage = new MarkdownStorage({ fs: freshMarkdownFs });
    const restoredProject = await freshMarkdownStorage.importProject(d1Bundle);
    expect(restoredProject).toEqual(project);

    // Export bundle from restored Markdown storage
    const restoredBundle = await freshMarkdownStorage.exportProject(project.id);

    // FINAL ASSERTION: Zero loss across both modes
    expect(restoredBundle.project).toEqual(project);
    expect(restoredBundle.tasks).toEqual([task1, task2, task3, task4]);
    expect(restoredBundle.version).toBe(markdownBundle.version);
  });
});
