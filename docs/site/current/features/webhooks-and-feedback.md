---
title: Webhooks and Feedback Forms
description: Send events from external tools into Bitig with incoming webhooks, and collect feedback from outside your team through public forms, an embeddable widget, and Turnstile protection.
section: features
order: 90
summary: How incoming webhooks create awaiting-approval tasks, how feedback forms collect submissions from outside your team, and how both are triaged into the backlog.
keywords:
  - webhooks
  - incoming webhooks
  - webhook token
  - payload mapping
  - regenerateToken
  - feedback forms
  - embed.js
  - Turnstile
  - spam
  - triage
---

Bitig accepts work from two outside sources: **incoming webhooks**, which external tools call with a JSON payload, and **feedback forms**, which people outside your team fill in on a public page. Both create tasks that start in **Awaiting approval** (`pendingApproval: true`). A project member approves each one, and it then becomes a normal backlog task. Agents cannot approve these tasks themselves.

## Incoming Webhooks

A webhook is a project-scoped endpoint with a secret token. Each webhook belongs to one project and has these settings:

- `name`: a label shown in the project.
- `provider`: how the payload is read. One of `generic`, `sentry`, `jira`, or `github`. The default is `generic`.
- `enabled`: a disabled webhook returns `403` and creates nothing. The default is `true`.
- `mapping`: optional dot-path overrides for `title`, `description`, `priority`, and `labels`.
- `defaultPriority` and `defaultLabels`: applied when the payload does not supply a value.
- `skipPendingFeedback`: when `true`, a payload that matches a still-pending feedback task is ignored instead of creating a duplicate.

### Create a webhook

Webhooks are managed under the project's settings or through the REST API at `/api/webhooks`:

```text
POST /api/webhooks
{ "projectId": "<projectId>", "name": "Billing alerts", "provider": "generic" }
```

The response includes the webhook's token. The receiver URL is:

```text
POST https://bitig.example.com/webhooks/<token>
Content-Type: application/json
```

The token is the only credential for the receiver. Keep it in the sending tool's secret store, not in source control. Tokens use the form `whk_` followed by 32 to 64 lowercase hexadecimal characters. A request with an unknown token returns `404` and is counted as an authentication failure for rate limiting.

### Payload field mapping

Bitig first tries the provider's own format, then falls back to generic field names. A `mapping` overrides any field it names.

| Task field    | Generic fallback order                | Mapping key           |
| ------------- | ------------------------------------- | --------------------- |
| `title`       | `title`, `summary`, `name`, `message` | `mapping.title`       |
| `description` | `description`, `body`, `details`      | `mapping.description` |
| `priority`    | `priority`, `severity`, `level`       | `mapping.priority`    |
| `labels`      | `labels`, `tags`                      | `mapping.labels`      |

Mapping values are dot-paths into the JSON body, for example:

```json
{
  "title": "issue.fields.summary",
  "description": "issue.fields.description",
  "priority": "issue.fields.priority.name",
  "labels": "issue.fields.labels"
}
```

If no title can be found, the request is rejected with a validation error and no task is created. Labels from `defaultLabels` are merged with labels from the payload. Priority from the payload wins over `defaultPriority`. Every task created by a webhook starts with `pendingApproval: true`.

### Provider behaviour

- **`generic`** uses the fallback fields above.
- **`jira`** reads `fields.summary`, `fields.description`, and `fields.priority`, prefixes the title with the issue key, and adds the issue type as a label.
- **`github`** reads the issue or pull request title and number, and adds the `github` label.
- **`sentry`** creates tasks only for the `created`, `regressed`, and `triggered` actions. Other actions are ignored. When a Sentry issue is marked resolved, Bitig finds the linked task and marks it `done` with the actor `sentry`, so the backlog stays in step with Sentry. The link is kept in the task description as a `Sentry Issue` line.

Webhook calls that match a pending feedback task are dropped with `{ "status": "ignored", "reason": "pending_feedback_skipped" }` when `skipPendingFeedback` is on.

### Rotate the secret token

Rotating a webhook token invalidates the old URL immediately. Send `regenerateToken: true` in a `PATCH` to `/api/webhooks/:id`:

```text
PATCH /api/webhooks/<webhookId>
{ "regenerateToken": true }
```

Update the sending tool with the new URL before you rotate in production, or accept that deliveries will fail with `404` until you do. Rotation does not change the webhook's tasks, comments, or settings.

### Awaiting-approval intake

Every task a webhook creates appears in the triage queue. Open **Overview** and look in **Needs you** for the **Awaiting approval** group, or list them with `list_tasks` and `pendingApproval: true`. Approving a task clears the flag and moves it to `todo`. Until approval, an agent cannot move the task to `in_progress` or `done`.

## Feedback Forms

A feedback form collects submissions from people outside your team. Each submission becomes a task in Awaiting approval. Rejected and spam submissions are kept for a short time and then deleted.

### Create a form

1. Open the project and go to the **Feedback** tab.
2. Create a form. Set its name, the title shown to submitters, the fields to ask for (email, name, categories), whether Turnstile applies, and the allowed origins.
3. Copy the public link, the iframe snippet, or the `embed.js` snippet from the same tab.

Forms can also be managed through the REST API, for example `POST /api/feedback-forms`. Each form has a public ID, and the public routes are:

- `/f/<publicId>` shows the form.
- `/f/<publicId>/privacy` shows the privacy note for that form.

### Publish a form

**Direct link.** Share `https://bitig.example.com/f/<publicId>`.

**Iframe.** Place the form inline. Use `?embed=1` for the layout without page chrome:

```html
<iframe
  src="https://bitig.example.com/f/<publicId>?embed=1"
  title="Send feedback"
  loading="lazy"
  style="width: 100%; height: 600px; border: 0;"
></iframe>
```

**Floating button (`/embed.js`).** Add one script tag to the host page. It adds a **Feedback** button in the bottom-right corner that opens the form in a panel:

```html
<script src="https://bitig.example.com/embed.js" data-form="<publicId>" async></script>
```

The widget adds a single `div#bitig-feedback-widget` and does not change other elements on the host page. It passes the host page URL to the form as `pageUrl`, without the query string or fragment, so tokens in the URL are not sent. It closes with the close button or the Escape key.

### Allowed origins

Allowed origins list the host sites that may show the form in an iframe. The browser blocks framing from any other site.

- Enter each origin as scheme plus host, for example `https://www.example.com`. Paths, user info, and query strings are rejected.
- A form with no allowed origins cannot be embedded. The direct link still works, because it runs on the Bitig host.

### Turnstile protection

Turnstile is Cloudflare's bot challenge. It is optional and set per form.

1. Create a Turnstile widget in the Cloudflare dashboard and add your Bitig host to its hostnames.
2. Set the site key in `apps/worker/wrangler.jsonc` under `vars.TURNSTILE_SITE_KEY`.
3. Store the secret key as a Worker secret, never in the repository: `wrangler secret put TURNSTILE_SECRET_KEY`.
4. Enable Turnstile on the form.

If the secret key is empty, server-side verification is skipped even for forms that enable Turnstile. Submissions are then checked only by the other controls below.

### Abuse controls

A submission must pass these checks before it creates a task:

- A honeypot field. Submissions that fill it are dropped silently.
- A signed form timestamp. The form must take at least 3 seconds and at most 2 hours to fill in.
- Rate limits per IP and form: 5 submissions per 10 minutes, and 60 per hour per form.
- A duplicate check that drops repeats within 24 hours.
- A spam score. High-scoring submissions are recorded as spam and create no task. Forms can list banned words that add to the score.
- A cap of 500 pending submissions per form. New submissions are refused while the cap is reached.

Members can block and unblock a hashed IP address for a form through the feedback forms API (`block-ip` and `unblock-ip`).

### Triage into the backlog

Open the **Awaiting approval** group for the project. Each submission can be:

- **Approved.** It becomes a normal backlog task. Its feedback entry records the outcome as approved.
- **Merged** into an existing task. Bitig adds a comment to the target task that links back to the submission.
- **Rejected.** It is kept for 30 days, then deleted.
- **Marked as spam.** It is kept for 30 days, then deleted.

Approved submissions stay with the project.

### Privacy and retention

- Submitter IP addresses are never stored in plain text. They are stored as an HMAC keyed by `FEEDBACK_IP_SECRET`, or by a key derived from `SESSION_SECRET` when `FEEDBACK_IP_SECRET` is not set.
- A submission keeps the fields the form asks for, the page URL it came from, and the timestamp.
- Pending submissions stay in Awaiting approval until a member acts on them.
- A daily cleanup at 03:00 UTC deletes rejected and spam submissions that are older than 30 days.

### Verify a form end to end

1. Submit the public link.
2. Open the project. The submission appears in **Awaiting approval**.
3. Approve it. It moves to the backlog as a normal task.
