---
title: Self-host Bitig on Cloudflare
description: Provision Cloudflare resources, configure Worker bindings and secrets, apply D1 migrations, and deploy Bitig.
section: tutorials
order: 60
summary: Prepare D1, R2, Durable Objects, Queues, Vectorize, and Email Sending for a self-hosted Bitig deployment.
keywords:
  - self-host
  - Cloudflare
  - D1
  - R2
  - Durable Objects
  - Vectorize
---

This guide prepares a Cloudflare account for Bitig's Worker and D1 deployment. It assumes you have the repository, an authenticated Wrangler CLI, and permission to create Workers resources. Resource names and binding IDs must match your deployment configuration.

## 1. Provision the Cloudflare resources

Create the resources used by the application:

- A D1 database for projects, tasks, users, and configuration.
- An R2 bucket for attachment bytes.
- Durable Object namespaces for `RateLimiter`, `RealtimeHub`, and `LoginChallenge`.
- A Queue for project memory curation, plus its dead-letter queue.
- A Vectorize index for project memory search.
- A Workers AI binding for embedding and curation jobs.
- An Email Sending binding and a verified sender address for sign-in and invitation messages.

The D1 binding's migrations directory is `packages/storage-d1/migrations`. R2, Vectorize, queue, and email resources are optional for limited deployments, but their features will not be available without the matching bindings. See [Worker Configuration](/docs/reference/configuration).

## 2. Configure `wrangler.jsonc`

Edit `apps/worker/wrangler.jsonc` for the deployment environment. Set the D1 database ID, R2 bucket, Durable Object bindings and migrations, Queue producer and consumer, Vectorize index, Workers AI, Email Sending, and static assets binding. Keep environment-specific IDs out of shared configurations when they differ between environments.

Set non-secret values in the `vars` block, including allowed origins, `MAIL_FROM`, and Turnstile's public site key when used. Set secrets with Wrangler rather than committing them. The [Configuration Reference](/docs/reference/configuration) lists each binding and validated variable.

## 3. Add required secrets

Set at least a strong `SESSION_SECRET` for browser sessions. Configure the T3 token encryption key if you will connect T3 hosts, and the Turnstile secret if you enabled Turnstile. Use `wrangler secret put NAME` and enter each value at the prompt; do not put secret values in `wrangler.jsonc`, shell history, or source control.

For local development, use an untracked `apps/worker/.dev.vars` file with the same secret names. Confirm that production environment variables and bindings match the environment you intend to deploy.

## 4. Apply migrations and deploy

From the repository root, use the Makefile targets documented in the project setup. Run `make check` to build and verify the project. Review `make deploy` before using it: it applies remote D1 migrations and publishes the Worker and web assets. Deployment is an operational step; run it only when you have approval to publish to the target account.

After deployment, verify `/health`, sign-in email delivery, and the dashboard. If configured, also test attachment upload, realtime updates, memory search, and feedback submission. Check [Quickstart Cloud](/docs/getting-started/quickstart-cloud), [Security](/docs/reference/security), and [Organisations and Sign-In](/docs/features/organisations-and-auth) for user access and hardening details.
