/**
 * Shared contract suite for `StorageProvider` adapters.
 *
 * Usage from an adapter package:
 *
 *   runStorageContractSuite("D1Storage", async (runtime) => {
 *     const storage = new D1Storage(db, runtime);
 *     return { storage, dispose: () => resetDb(db) };
 *   });
 *
 * Adapters must pass the supplied `runtime` (clock + ID generator) through so
 * timestamps and ordering are deterministic.
 *
 * Each area of the contract lives in `./contract/<area>.ts` and registers its own
 * `describe` block; this file wires them together in the order they run.
 */
import { afterEach, beforeEach, describe } from "vitest";
import { createTestRuntime, type TestRuntime } from "./fixtures";
import { describeSourceThread } from "./source-thread";
import type { ContractContext, StorageHarness } from "./contract/context";
import { registerAbortContract } from "./contract/abort";
import { registerAttachmentsContract } from "./contract/attachments";
import { registerCheckpointsContract } from "./contract/checkpoints";
import { registerCommentsContract } from "./contract/comments";
import { registerContainmentContract } from "./contract/containment";
import { registerDependenciesContract } from "./contract/dependencies";
import { registerIntegrityContract } from "./contract/integrity";
import { registerInteroperabilityContract } from "./contract/interoperability";
import { registerProjectsContract } from "./contract/projects";
import { registerTaskCompletionContract } from "./contract/task-completion";
import { registerTasksContract } from "./contract/tasks";
import { registerTasksWorkflowContract } from "./contract/tasks-workflow";
import { registerTicketCodesContract } from "./contract/ticket-codes";
import { registerWebhooksContract } from "./contract/webhooks";

export {
  TEST_EPOCH,
  createSequentialIdGenerator,
  createTestClock,
  createTestRuntime,
} from "./fixtures";
export type { TestClock, TestRuntime } from "./fixtures";
export type { StorageHarness } from "./contract/context";

export type StorageFactory = (runtime: TestRuntime) => Promise<StorageHarness> | StorageHarness;

export function runStorageContractSuite(name: string, factory: StorageFactory): void {
  describe(`StorageProvider contract: ${name}`, () => {
    let harness: StorageHarness;

    const ctx: ContractContext = {
      get storage() {
        return harness.storage;
      },
      get harness() {
        return harness;
      },
    };

    beforeEach(async () => {
      harness = await factory(createTestRuntime());
    });

    afterEach(async () => {
      await harness.dispose?.();
    });

    describeSourceThread(() => ctx.storage);
    registerProjectsContract(ctx);
    registerTasksContract(ctx);
    registerTasksWorkflowContract(ctx);
    registerTaskCompletionContract(ctx);
    registerDependenciesContract(ctx);
    registerContainmentContract(ctx);
    registerCommentsContract(ctx);
    registerAttachmentsContract(ctx);
    registerCheckpointsContract(ctx);
    registerWebhooksContract(ctx);
    registerAbortContract(ctx);
    registerTicketCodesContract(ctx);
    registerInteroperabilityContract(ctx);
    registerIntegrityContract(ctx);
  });
}
