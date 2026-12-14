---
title: Worker Configuration
description: Cloudflare Worker bindings, Durable Objects, queues, cron triggers, environment variables, and secrets for a self-hosted Bitig deployment.
section: reference
order: 50
summary: Reference for apps/worker/wrangler.jsonc bindings and the environment variables and secrets validated in apps/worker/src/config.ts.
keywords:
  - configuration
  - wrangler
  - bindings
  - secrets
  - environment
  - durable-objects
---

The Cloudflare deployment is configured in `apps/worker/wrangler.jsonc` (bindings and plain variables) and through Worker secrets. Values are validated at startup by `apps/worker/src/config.ts`. Invalid values stop the Worker with a configuration error. Local development reads secrets from `apps/worker/.dev.vars`.

## Bindings

| Binding                | Type            | Resource                  | Purpose                                                                                                        |
| :--------------------- | :-------------- | :------------------------ | :------------------------------------------------------------------------------------------------------------- |
| `DB`                   | D1 database     | `bitig-db`                | Projects, tasks, comments, auth, tenancy, and T3 state. Migrations come from `packages/storage-d1/migrations`. |
| `ATTACHMENTS`          | R2 bucket       | `bitig-attachments`       | Attachment payloads. Optional when attachments are not used.                                                   |
| `EMAIL`                | Send Email      | `send_email` binding      | Transactional email for verification codes and invitations.                                                    |
| `AI`                   | Workers AI      | `ai` binding              | Project memory embeddings and curation.                                                                        |
| `PROJECT_MEMORY_INDEX` | Vectorize index | `bitig-project-memory`    | Project memory search.                                                                                         |
| `MEMORY_QUEUE`         | Queue producer  | `bitig-memory-curation`   | Enqueues memory curation jobs.                                                                                 |
| `RATE_LIMITER`         | Durable Object  | `RateLimiter` (SQLite)    | Per-IP and per-policy rate-limit counters.                                                                     |
| `REALTIME_HUB`         | Durable Object  | `RealtimeHub` (SQLite)    | Workspace WebSocket fan-out.                                                                                   |
| `LOGIN_CHALLENGE`      | Durable Object  | `LoginChallenge` (SQLite) | Nostr (NIP-07) sign-in challenges.                                                                             |
| `ASSETS`               | Static assets   | `../web/dist`             | Dashboard SPA. Non-API paths fall back to `index.html`.                                                        |

The queue consumer `bitig-memory-curation` processes batches of up to 5 messages, with a 5-second batch timeout, at most 1 concurrent invocation, and up to 3 retries. Failed messages go to `bitig-memory-curation-dlq`.

### Routing

`run_worker_first` sends these paths to the Worker before static assets: `/api/*`, `/embed.js`, `/f/*`, `/health`, `/changelog`, `/mcp`, `/mcp/*`, and `/webhooks/*`.

### Cron triggers

| Schedule      | Purpose                                                                         |
| :------------ | :------------------------------------------------------------------------------ |
| `0 3 * * *`   | Daily cleanup, including expired feedback submissions.                          |
| `*/5 * * * *` | Reconciles work queues and active T3 runs so a stale run cannot strand a queue. |

## Plain Variables

Set in the `vars` block of `wrangler.jsonc`.

| Variable                | Default in repo                | Description                                                                                        |
| :---------------------- | :----------------------------- | :------------------------------------------------------------------------------------------------- |
| `ALLOWED_ORIGINS`       | empty                          | Comma-separated origins allowed to call `/api/*` cross-origin. Empty means same-origin only.       |
| `MAIL_FROM`             | `Bitig <noreply@workouse.com>` | Sender address for transactional email.                                                            |
| `BOOTSTRAP_ADMIN_EMAIL` | empty                          | Email seeded as the first platform admin and default organisation owner.                           |
| `NOSTR_AUTH_PUBKEYS`    | one key in the repo            | Comma-separated lowercase 64-character hex public keys allowed to sign in with NIP-07.             |
| `NOSTR_PROFILE_RELAYS`  | empty                          | Relays used to read Nostr profiles.                                                                |
| `TURNSTILE_SITE_KEY`    | set in the repo                | Public Turnstile key for feedback forms. Turnstile is disabled when both Turnstile keys are empty. |
| `STORAGE_MODE`          | `cloudflare`                   | `cloudflare` (D1 through this Worker) or `local` (in-memory placeholder).                          |
| `HIERARCHY_MODE`        | core default                   | Task hierarchy mode. Accepts the values defined in `@bitig/core`.                                  |

## Secrets and Sensitive Variables

Set with `wrangler secret put <NAME>` for deployments. Put the same names in `apps/worker/.dev.vars` for local development.

| Name                         | Required           | Constraints and purpose                                                                                                    |
| :--------------------------- | :----------------- | :------------------------------------------------------------------------------------------------------------------------- |
| `SESSION_SECRET`             | Yes for sessions   | At least 32 characters. Signs the `__Host-bitig_session` cookie.                                                           |
| `RESEND_API_KEY`             | Optional           | Fallback email provider when Cloudflare Email Sending is not used.                                                         |
| `MCP_AUTH_TOKEN`             | Optional           | Legacy bearer token for `/mcp`. Clients send `Authorization: Bearer`.                                                      |
| `MCP_URL_TOKEN`              | Optional           | Legacy token accepted as `/mcp?token=` for clients that cannot send headers. Leave empty to disable.                       |
| `T3_ENCRYPTION_KEY`          | For T3 connections | At least 32 characters. Key material for AES-256-GCM encryption of T3 OAuth tokens. Empty disables the T3 connection.      |
| `T3_CF_ACCESS_CLIENT_ID`     | Optional           | Cloudflare Access service-token client ID for T3 host requests.                                                            |
| `T3_CF_ACCESS_CLIENT_SECRET` | Optional           | Cloudflare Access service-token secret for T3 host requests.                                                               |
| `TURNSTILE_SECRET_KEY`       | Optional           | Turnstile secret for feedback form verification.                                                                           |
| `FEEDBACK_IP_SECRET`         | Optional           | Keys the derivation of client-IP identifiers for feedback submissions. When unset, a key is derived from `SESSION_SECRET`. |

Do not commit secret values. Keep them in Worker secrets or in an untracked `.dev.vars` file.

## T3 Stuck-Run Tuning

These optional variables control when a running T3 task is flagged as stuck. Defaults apply when they are unset.

| Variable                   | Default | Description                                                 |
| :------------------------- | :------ | :---------------------------------------------------------- |
| `T3_STUCK_IDLE_MINUTES`    | 10      | Minutes without activity before a run is considered idle.   |
| `T3_STUCK_EDIT_LIMIT`      | 5       | Number of edits without progress that marks a run as stuck. |
| `T3_STUCK_STEP_MINUTES`    | 10      | Base time allowed for one step.                             |
| `T3_STUCK_STEP_MULTIPLIER` | 3       | Multiplier applied to the step time. Must be at least 2.    |

## Stalled-Work Detection

These optional variables control when work that nothing moves is marked as stalled. Both are positive minutes.

| Variable                | Default | Description                                                                           |
| :---------------------- | :------ | :------------------------------------------------------------------------------------ |
| `STALLED_QUEUE_MINUTES` | 30      | Minutes without progress before an active queue is marked as stalled.                 |
| `STALLED_GRACE_MINUTES` | 15      | Minutes work may sit between two steps, such as a merge, before it counts as stalled. |

## Local Development

- Copy the secret names above into `apps/worker/.dev.vars`.
- `make dev` runs `wrangler dev` for the Worker and Vite for the dashboard.
- Use `make deploy` to deploy. Deployments require explicit operator approval and are not run automatically.

See [Security](/docs/reference/security) for how these secrets are used.
