---
title: Organisations and Sign-In
description: How Bitig accounts, organisations, roles, invitations, email codes, Nostr sign-in, sessions, personal access tokens, and managed MCP tokens fit together in the Cloudflare-hosted edition.
section: features
order: 100
summary: Sign-in with email codes or NIP-07 Nostr keys, server-side sessions, organisation roles and invitations, and the two kinds of tokens used by the REST API and MCP.
keywords:
  - organisation
  - roles
  - owner
  - editor
  - viewer
  - invitation
  - email code
  - NIP-07
  - Nostr
  - session
  - personal access token
  - btg
  - MCP token
---

Bitig's hosted edition, built on Cloudflare D1, supports many people and many organisations on one deployment. This page describes how people sign in, what an organisation lets them do, and which credential to use for each client. Local Markdown storage has a single local user and does not use these features.

## Accounts and Sign-In

There are two ways to sign in. Both create a server-side session.

### Email one-time codes

1. Enter your email address. Bitig sends a sign-in code by email.
2. Enter the code. Bitig checks it and starts a session.

Email is sent through Cloudflare Email Sending when the `EMAIL` binding is configured. When `RESEND_API_KEY` is also set, Bitig retries a message through Resend if the Cloudflare send fails. If neither provider is configured, messages are logged instead of sent. Set `MAIL_FROM` to a sender address verified with your mail provider.

The address `BOOTSTRAP_ADMIN_EMAIL` is granted the platform `admin` role when it first verifies a code. Every other address signs in as an ordinary user.

### Nostr (NIP-07) sign-in

Bitig also accepts a Nostr key from a browser extension that implements NIP-07.

1. The browser asks the server for a login challenge. Each challenge expires after 5 minutes.
2. The extension signs the challenge with your key.
3. The server verifies the signature and the challenge's origin, then starts a session.

Any valid key can register as an ordinary user. Keys on the operator allowlist get operator access on top of that. A signed-in Nostr user can refresh their display name and avatar from their Nostr profile with **sync profile** (`POST /api/me/nostr/sync`). Profile data is read from the configured relays, and the sync does not change the key that signs you in.

## Sessions

A successful sign-in creates a server-side session stored in D1 and sends a `__Host-bitig_session` cookie. Sessions last 7 days.

- Sign-out ends the current session.
- You can list your active sessions and revoke any of them, or revoke all others at once (`/api/me/sessions`).
- Changing your email address signs out every other session for your account.

Session cookies are for the browser app. Scripts and agents use one of the token types below.

## Organisations and Roles

An organisation groups members, projects, and feedback forms. A user can belong to several organisations, and the active one is chosen per request.

Each membership has one of three roles:

| Role     | What it allows                                                                                                                                    |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `viewer` | Read projects, tasks, comments, attachments, checkpoints, and webhooks.                                                                           |
| `editor` | Everything a viewer can do, plus create and change projects, tasks, comments, attachments, checkpoints, and webhooks. Editors can export backups. |
| `owner`  | Everything an editor can do, plus manage the organisation, its members and invitations, import backups, and create or delete projects.            |

Role checks run on the server, so the web interface cannot grant more than the role allows.

### Invitations

An owner invites someone by email with a chosen role. The role defaults to `editor`.

1. The owner sends the invitation. Bitig emails a link.
2. The invitee opens the link and accepts it.

Owners can revoke a pending invitation at any time, and a revoked invitation cannot be accepted. Owners can also change a member's role or remove the member.

## Personal Access Tokens

A personal access token (PAT) lets a script, an agent, or the CLI act as you. Tokens start with `btg_` and are shown once when created.

- Create and revoke tokens in the web app's account settings, or through `/api/me/tokens`.
- Send the token as `Authorization: Bearer btg_...` on REST calls.
- A token acts with your own role in each organisation. To scope a call to one organisation, add the `X-Bitig-Org: <orgId>` header. A token scoped to another organisation is refused.
- Store the token in a secret manager or an environment variable, never in source control. Revoke it as soon as it is no longer needed.

## Managed MCP Tokens

Managed MCP tokens connect an MCP client, such as an agent, to `/mcp` without sharing a personal token. They are available when the deployment runs in Cloudflare storage mode.

- Create a token in the web app, or through `/api/mcp-tokens`. Give it an optional expiry time.
- The token authorises MCP calls for the organisation it was created in.
- Revoke a token through the same interface, or with `DELETE /api/mcp-tokens/:id`.

Legacy shared tokens (`MCP_AUTH_TOKEN` and `MCP_URL_TOKEN`) still work for existing deployments. Prefer managed tokens for new clients, because each one can be revoked on its own.

## Choosing a Credential

- **Browser on the dashboard:** session cookie from email code or Nostr sign-in.
- **REST scripts, CLI automation:** personal access token with `Authorization: Bearer btg_...`.
- **MCP clients, agents:** managed MCP token, or a personal access token for `/mcp`.
- **Public feedback forms and webhooks:** no account. Feedback forms use Turnstile and abuse controls, and webhooks use their secret token in the URL.
