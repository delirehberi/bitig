import type { AgentRun, OrganisationRole, StorageProvider, User } from "@bitig/core";
import type { AppConfig } from "./config";
import type { Mailer } from "./mailer";
import type { NostrProfileFetcher } from "./nostr-profile";

export interface AppEnv {
  Bindings: Env;
  Variables: {
    config: AppConfig;
    storage: StorageProvider;
    customStorageFactory: boolean;
    t3Fetch: typeof fetch | undefined;
    mailer: Mailer;
    nostrProfileFetcher: NostrProfileFetcher;
    user: User | undefined;
    sessionId: string | undefined;
    orgId: string | undefined;
    orgRole: OrganisationRole | undefined;
    agentRun: AgentRun | undefined;
    feedbackAllowedOrigins: string[] | undefined;
  };
}
