/**
 * Optional host hooks for umbrella base sync and cross-umbrella dependency gating (#BIT-335).
 */
import type {
  AgentRun,
  OperationOptions,
  ReportUmbrellaBaseSyncInput,
  SyncUmbrellaFromBaseInput,
  Task,
} from "@bitig/core";

interface SyncUmbrellaFromBaseToolResult {
  readonly status: "instructed";
  readonly parentTaskId: string;
  readonly label: string;
  readonly baseRef: string;
  readonly strategy: "merge" | "rebase";
  readonly branch: string;
  readonly worktreePath: string;
  readonly run: AgentRun;
  readonly instructions: string;
}

interface ReportUmbrellaBaseSyncToolResult {
  readonly status: "ok" | "conflict";
  readonly run: AgentRun;
  readonly needsHuman?: string | undefined;
}

interface CrossUmbrellaBlock {
  readonly code: string;
  readonly reason: "done_not_in_branch";
}

interface CrossUmbrellaDependsWarning {
  readonly dependencyCode: string;
  readonly dependencyUmbrellaCode: string;
  readonly dependentUmbrellaCode: string;
  readonly message: string;
}

export interface RegisterUmbrellaSyncOptions {
  readonly syncUmbrellaFromBase?:
    ((input: SyncUmbrellaFromBaseInput, signal: AbortSignal) => Promise<SyncUmbrellaFromBaseToolResult>) | undefined;
  readonly reportUmbrellaBaseSync?:
    | ((input: ReportUmbrellaBaseSyncInput, signal: AbortSignal) => Promise<ReportUmbrellaBaseSyncToolResult>)
    | undefined;
  /** Finished cross-umbrella deps whose code is not yet in this task's umbrella branch. */
  readonly resolveCrossUmbrellaBlocks?:
    | ((
        task: Pick<Task, "id" | "parentId" | "dependsOn">,
        opts: OperationOptions,
      ) => Promise<readonly CrossUmbrellaBlock[]>)
    | undefined;
  /** Cross-umbrella `dependsOn` links to warn about when creating/updating a task. */
  readonly detectCrossUmbrellaDepends?:
    | ((
        dependent: Pick<Task, "id" | "parentId">,
        dependencyIds: readonly string[],
        opts: OperationOptions,
      ) => Promise<readonly CrossUmbrellaDependsWarning[]>)
    | undefined;
}
