---
title: Security Overview
description: User-facing overview of Bitig authentication, token handling, roles, encryption at rest for T3 tokens, CSRF and CORS, rate limiting, security headers, and how to report a vulnerability.
section: reference
order: 60
summary: Distilled security model for operators and users of Bitig, covering sign-in, MCP credentials, organisation roles, encryption, CSRF and CORS, rate limits, HTTP headers, and disclosure.
keywords:
  - security
  - authentication
  - tokens
  - csp
  - rate-limit
  - encryption
  - disclosure
---

This page summarises how Bitig protects accounts, credentials, and data. The full technical threat model is in the repository's `docs/security.md`.

## Authentication

- **Dashboard sign-in** uses a one-time email verification code or a NIP-07 Nostr signature. Successful sign-in sets the `__Host-bitig_session` cookie, which is HMAC-signed with `SESSION_SECRET`.
- **Personal access tokens** start with `btg_`. They are sent as `Authorization: Bearer` and are bound to one organisation.
- **Remote MCP credentials** can be sent in a header (`Authorization: Bearer`) or, for clients that cannot send headers, in a URL query token. Prefer headers. Query tokens can end up in request logs and client configuration.
- **Managed MCP credentials** are created in the dashboard. Each has 32 random bytes. Bitig stores only a SHA-256 digest, the label, and optional expiry and revocation timestamps. The secret is shown once at creation and cannot be recovered afterwards. Revocation takes effect on the next request.
- Secret comparisons use constant-time algorithms.

Credentials grant access according to their role. A label is only a name, not an authorization scope.

## Roles and Access

Each organisation member has a role. Each request has a minimum role, and the Worker refuses requests from members below it with `403`. Organisation `editor`s can launch and control task runs and T3 threads on mapped projects. Only higher roles can manage T3 hosts and view encrypted connection material. Roles are enforced on the server, not in the dashboard.

## Encryption at Rest

- Issued T3 OAuth tokens are encrypted with AES-256-GCM using a random 96-bit IV for each write. The key is derived by SHA-256 from `T3_ENCRYPTION_KEY`, which must be at least 32 characters.
- Task descriptions, comments, checkpoints, and other content are stored unencrypted in Markdown or D1, like any other task text. Do not put secrets in task content. Bitig does not scan content for secrets.

## Cross-Site Request Protection

- All mutating `/api/*` requests are checked against the `Origin` header, then `Referer`, then `Sec-Fetch-Site` and the form content type when neither header is present. Cross-site requests are refused.
- CORS is allowed only for origins listed in `ALLOWED_ORIGINS`. An empty list means only same-origin requests are accepted.

## Rate Limiting

- `/api/*`: 1,000 requests per minute per client IP.
- `/mcp`: 1,000 requests per minute per client IP.
- `/webhooks/*`: 120 requests per minute per client IP.
- Failed authentication: 10 failed attempts per 15 minutes per client IP. Once exceeded, requests from that IP to `/api/*` and `/mcp` are refused with `429` before credentials are checked, including valid ones, until the window passes.

Rate-limit counters live in Durable Objects, so limits hold across Worker instances.

## Filesystem Safety (Local Storage)

The local Markdown backend builds every path from validated UUIDv7 identifiers and fixed names. Caller input cannot introduce `..`, absolute paths, or separators. Writes take an advisory file lock. See [Local Storage Format](/docs/reference/storage-format).

## HTTP Security Headers

The Worker sends these headers on every response:

- `Strict-Transport-Security: max-age=63072000; includeSubDomains`
- `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'`
- `X-Frame-Options: DENY`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: no-referrer`

The Content Security Policy blocks third-party scripts and framing of the dashboard.

## Reporting a Vulnerability

Do not open a public issue for a security problem. Report it privately through the disclosure process in the repository's `SECURITY.md`. The maintainers acknowledge reports within 72 hours and work with the reporter on a fix before any public disclosure.

## Related Pages

- [Configuration](/docs/reference/configuration) lists the secrets referenced above.
- [REST API](/docs/reference/rest-api) describes authentication and error responses.
