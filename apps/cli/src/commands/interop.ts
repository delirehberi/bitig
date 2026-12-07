/**
 * 'bitig export', 'bitig import', 'bitig backup', 'bitig restore' subcommands.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  BackupBundleSchema,
  ProjectBundleSchema,
  parseOrThrow,
} from "@bitig/core";
import type { Command } from "commander";
import type { StorageFactory } from "../storage-factory";

function readJsonFile(file: string): unknown {
  if (!existsSync(file)) {
    throw new Error(`File not found: ${file}`);
  }
  const text = readFileSync(file, "utf8");
  try {
    return JSON.parse(text);
  } catch (err: unknown) {
    throw new Error(`Invalid JSON in file: ${file}`, { cause: err });
  }
}

function writeOrPrint(data: unknown, filePath: string | undefined, summary: (path: string) => string): void {
  const json = JSON.stringify(data, null, 2);
  if (filePath) {
    writeFileSync(filePath, json, "utf8");
    console.log(summary(filePath));
  } else {
    console.log(json);
  }
}

function registerProjectInteropCommands(program: Command, getStorage: StorageFactory): void {
  program
    .command("export <projectId>")
    .description("Export a project and its tasks to JSON")
    .option("-f, --file <path>", "Output file path (defaults to stdout)")
    .action(async (projectId: string, options: { file?: string }) => {
      const storage = await getStorage();
      const bundle = await storage.exportProject(projectId);
      writeOrPrint(
        bundle,
        options.file,
        (file) =>
          `Exported project ${bundle.project.name} (${bundle.project.id}) with ${String(bundle.tasks.length)} task(s) to ${file}`,
      );
    });

  program
    .command("import <file>")
    .description("Import a project bundle from JSON file")
    .action(async (file: string) => {
      const bundle = parseOrThrow(ProjectBundleSchema, readJsonFile(file), "import");
      const storage = await getStorage({ createDataDir: true });
      const project = await storage.importProject(bundle);
      console.log(
        `Successfully imported project ${project.name} (${project.id}) with ${String(bundle.tasks.length)} task(s)`,
      );
    });
}

function registerBackupInteropCommands(program: Command, getStorage: StorageFactory): void {
  program
    .command("backup")
    .description("Export full backup of all projects and tasks")
    .option("-f, --file <path>", "Output file path (defaults to stdout)")
    .action(async (options: { file?: string }) => {
      const storage = await getStorage();
      const backup = await storage.exportAll();
      writeOrPrint(
        backup,
        options.file,
        (file) => `Backup completed: ${String(backup.bundles.length)} project(s) exported to ${file}`,
      );
    });

  program
    .command("restore <file>")
    .description("Restore full backup from JSON file")
    .action(async (file: string) => {
      const backup = parseOrThrow(BackupBundleSchema, readJsonFile(file), "restore");
      const storage = await getStorage({ createDataDir: true });
      await storage.importBackup(backup);
      console.log(`Successfully restored backup: ${String(backup.bundles.length)} project(s)`);
    });
}

export function registerInteropCommands(program: Command, getStorage: StorageFactory): void {
  registerProjectInteropCommands(program, getStorage);
  registerBackupInteropCommands(program, getStorage);
}
