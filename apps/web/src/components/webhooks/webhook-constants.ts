import type { WebhookProvider } from "@bitig/core";

export const WEBHOOK_PROVIDER_LABELS: Record<WebhookProvider, string> = {
  sentry: "Sentry",
  jira: "Jira",
  github: "GitHub",
  generic: "Generic JSON",
};
