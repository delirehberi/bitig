import type { Project } from "../../domain/types";
import type { StorageProvider } from "../../storage/provider";

export interface StorageHarness {
  readonly storage: StorageProvider;
  /** Releases resources (connections, temp dirs) after each test. */
  readonly dispose?: () => Promise<void> | void;
  /** Set to `false` for adapters that explicitly reject binary attachments. */
  readonly supportsAttachments?: boolean;
}

/**
 * What every contract area reads while its tests run. The suite passes getters, so each
 * test sees the harness created by the `beforeEach` of the current test.
 */
export interface ContractContext {
  readonly storage: StorageProvider;
  readonly harness: StorageHarness;
}

/** A valid UUIDv7 that no sequential test ID generator will ever produce. */
export const UNKNOWN_ID = "01940000-0000-7000-8fff-ffffffffffff";
export const MALFORMED_ID = "../not-an-id";

export function createProject(ctx: ContractContext, projectName = "Project"): Promise<Project> {
  return ctx.storage.createProject({ name: projectName });
}
