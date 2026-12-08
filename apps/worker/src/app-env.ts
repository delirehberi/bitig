import type { AgentRun, OrganisationRole, StorageProvider, User } from "@bitig/core";
import type { AppConfig } from "./config";
import type { Mailer } from "./mailer";
import type { NostrProfileFetcher } from "./nostr-profile";
import type { ProjectMemoryVectorBindings } from "./project-memory/vector-index";

export interface AppEnv {
  Bindings: Env;
  Variables: {
    config: AppConfig;
    storage: StorageProvider;
    customStorageFactory: boolean;
    t3Fetch: typeof fetch | undefined;
    mailer: Mailer;
    nostrProfileFetcher: NostrProfileFetcher;
    projectMemoryVectors: Pick<ProjectMemoryVectorBindings, "ai" | "index"> | undefined;
    user: User | undefined;
    sessionId: string | undefined;
    orgId: string | undefined;
    orgRole: OrganisationRole | undefined;
    mcpTokenLabel: string | undefined;
    agentRun: AgentRun | undefined;
    feedbackAllowedOrigins: string[] | undefined;
  };
}
