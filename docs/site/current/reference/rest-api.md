---
title: REST API Reference
description: Authentication, CSRF and CORS rules, rate limits, core /api endpoints, and error shapes for the Bitig Cloudflare Worker REST API.
section: reference
order: 30
summary: Reference for the Bitig REST API served by the Cloudflare Worker under /api, including session and personal access token authentication, X-Bitig-Org, CSRF, CORS, rate limits, and error responses.
keywords:
  - rest
  - api
  - authentication
  - bearer
  - csrf
  - cors
  - rate-limit
---

The Cloudflare Worker serves the REST API under `/api/*`. The dashboard and the `ApiStorage` client use it. Paths below are relative to the deployment origin.

## Public Endpoints

| Method | Path                 | Purpose                                                         |
| :----- | :------------------- | :-------------------------------------------------------------- |
| `GET`  | `/health`            | Liveness check. No authentication.                              |
| `GET`  | `/changelog`         | User-facing deploy changelog (`text/plain`). No authentication. |
| `GET`  | `/api/version`       | Deployed application version. No authentication.                |
| `*`    | `/api/auth/*`        | Sign-in: email verification codes and NIP-07 Nostr challenges.  |
| `*`    | `/api/invitations/*` | Public invitation lookup and acceptance.                        |

Everything else under `/api/*` requires authentication.

## Authentication

A request is authenticated by one of two credentials.

### Dashboard session cookie

Signing in issues the `__Host-bitig_session` cookie. The `__Host-` prefix requires `Secure`, `Path=/`, and no `Domain`. The cookie holds an HMAC-SHA256 signed value keyed by the `SESSION_SECRET` secret. Browser clients send it automatically.

### Personal access token

Send `Authorization: Bearer btg_...`. Tokens start with `btg_` and are bound to one organisation. Send `X-Bitig-Org` with the organisation ID or slug to name it explicitly. If the header names a different organisation than the token's, the request receives `404 not_found`.

```bash
curl -sS https://bitig.example.com/api/projects \
  -H "Authorization: Bearer btg_xxxxxxxx" \
  -H "X-Bitig-Org: my-team"
```

With a session cookie, `X-Bitig-Org` (or the `orgId` query parameter when the header is absent) selects the organisation. The signed-in user must be a member of it.

Each organisation role has a minimum for each request. A caller below that role receives `403 forbidden`.

## CSRF Protection

Every mutating request (`POST`, `PUT`, `PATCH`, `DELETE`) under `/api/*` is checked, in this order:

1. If an `Origin` header is present, it must equal the Worker's own origin or an entry in `ALLOWED_ORIGINS`. Otherwise the request is refused with `403`.
2. If there is no `Origin` but a `Referer` is present, its origin is checked the same way.
3. If neither header is present, `Sec-Fetch-Site: cross-site` is refused. Form-encoded, multipart, and `text/plain` bodies are refused as cross-site form submissions.

Requests that send a bearer token from a non-browser client usually carry no `Origin`. They pass step 3 unless they send a form content type.

## CORS

Same-origin requests need no CORS configuration. The Worker grants cross-origin access only to origins listed in `ALLOWED_ORIGINS`, a comma-separated list. An empty value means same-origin only. It is set through the `ALLOWED_ORIGINS` variable; see [Configuration](/docs/reference/configuration).

## Rate Limits

Limits apply per client IP, counted in Durable Objects, and return `429 Too Many Requests` when exceeded.

| Policy                 | Scope                                                         | Limit                             |
| :--------------------- | :------------------------------------------------------------ | :-------------------------------- |
| REST API               | `/api/*`                                                      | 1,000 requests per minute         |
| MCP                    | `/mcp`                                                        | 1,000 requests per minute         |
| Webhooks               | `/webhooks/*`                                                 | 120 requests per minute           |
| Authentication failure | Failed sign-in and invalid credentials on `/api/*` and `/mcp` | 10 failed attempts per 15 minutes |

Failed credentials count toward the authentication-failure budget. Once it is used up, requests from that IP to `/api/*` and `/mcp` receive `429` before credentials are checked. Requests without credentials do not count. A successful sign-in does not reset the counter.

## Core Resource Endpoints

All paths are under `/api`. Path parameters use `:id`, which accepts a UUIDv7 or, for tasks, a ticket code such as `BIT-12`.

### Projects

- `GET /api/projects`, `POST /api/projects`
- `GET /api/projects/:id`, `DELETE /api/projects/:id`
- `GET /api/projects/:id/export`
- `GET /api/projects/:id/run-settings`
- Feedback forms, approval gates, and project memory are nested under `/api/projects/:id/...`.

### Tasks

- `GET /api/tasks`, `POST /api/tasks`
- `GET /api/tasks/hierarchy/inventory`, `POST /api/tasks/hierarchy/import`
- `GET /api/tasks/:id`, `PATCH /api/tasks/:id`, `DELETE /api/tasks/:id`
- `POST /api/tasks/:id/complete`
- `GET /api/tasks/:id/links`
- `GET /api/tasks/:id/comments`
- `GET /api/tasks/:id/attachments`, `POST /api/tasks/:id/attachments`
- `GET /api/tasks/:id/checkpoints`
- Handoffs, feedback, run milestones, run controls, and approval gates are nested under `/api/tasks/:id/...`.

### Comments, attachments, and webhooks

- `DELETE /api/comments/:id`
- `GET /api/attachments/:id`, `DELETE /api/attachments/:id`
- `GET /api/webhooks`, `POST /api/webhooks`, `GET /api/webhooks/:id`, `DELETE /api/webhooks/:id`

Incoming webhook deliveries are received at `/webhooks/*`, outside `/api`, under their own rate limit.

### Other groups

- `/api/me`: the signed-in user's profile.
- `/api/orgs`: organisations, members, invitations, roles, run levels, and AI router settings.
- `/api/backup`: project backup export.
- `/api/notifications`: notification center.
- `/api/realtime`: workspace realtime connection.
- `/api/t3`: T3 Code host management and OAuth.
- `/api/mcp-tokens`: managed MCP credentials (`GET` lists metadata, `POST` creates, `DELETE /:id` revokes).
- `/api/work-queue`, `/api/work-queues`, `/api/work-queue-items`: work queues.
- `/api/admin`: platform administration.

### MCP

`/mcp` serves Streamable HTTP MCP. It accepts `Authorization: Bearer btg_...`, managed MCP credentials, and the legacy `MCP_AUTH_TOKEN` and `MCP_URL_TOKEN` secrets. See the [MCP Tools Reference](/docs/reference/mcp-tools).

## Error Responses

Errors are JSON objects with an `error` code and, where relevant, a `message`:

```json
{ "error": "not_found", "message": "Task BIT-999 not found" }
```

| HTTP | `error`            | Meaning                                                                                     |
| :--- | :----------------- | :------------------------------------------------------------------------------------------ |
| 400  | `validation_error` | Request body or parameters failed validation. Includes `details` with the validator issues. |
| 403  | `forbidden`        | Authenticated but not permitted, or refused by CSRF or CORS.                                |
| 404  | `not_found`        | The resource or route does not exist.                                                       |
| 409  | `project_busy`     | The project is locked by another write. Retry after a short delay.                          |
| 429  | (rate limit)       | Rate limit exceeded. See the response headers for the reset window.                         |
| 500  | `internal_error`   | Unexpected failure. The message is not exposed.                                             |

Email delivery failures return `error: "email_delivery_failed"`. Details of failed requests are logged server-side, not returned to the client.
