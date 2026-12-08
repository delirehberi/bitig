---
title: Automate Tasks with Webhooks
description: Create a project webhook, map an external payload to task fields, verify delivery, and rotate its secret.
section: tutorials
order: 50
summary: Send GitHub, CI, or generic JSON events into a project's approval queue with an incoming webhook.
keywords:
  - webhooks
  - GitHub
  - CI
  - payload mapping
  - rotate secret
---

An incoming webhook turns an event from GitHub, CI, or another system into a project task. New webhook tasks wait in **Awaiting approval** until a person reviews them.

## 1. Create a project webhook

Open the target project's settings and create a webhook. Choose a descriptive name and provider: use `github` for GitHub issue or pull request events, or `generic` for a custom JSON payload. Set default priority and labels if you want consistent triage metadata. The webhook is scoped to that project.

Copy the generated receiver URL and store it in the sending system's secret store. Its token is a credential: do not commit it or paste it into public logs. See [Webhooks and Feedback Forms](/docs/features/webhooks-and-feedback).

## 2. Map payload fields

For `generic`, Bitig can read common fields such as `title`, `summary`, `name`, or `message`. Configure explicit dot-path mappings when the sending tool nests values. For example:

```json
{
  "title": "issue.title",
  "description": "issue.body",
  "priority": "severity",
  "labels": "issue.labels"
}
```

Mapping paths are read from the incoming JSON object. Ensure that every payload provides a non-empty title; requests without one are rejected. For GitHub, use the `github` provider to read the issue or pull request title and number and add the `github` label. Check [REST API Reference](/docs/reference/rest-api) for the endpoint contract.

## 3. Test delivery

Configure the sender to `POST` JSON to the webhook URL with `Content-Type: application/json`. Trigger a test event and inspect the response from the sending service. Then check **Overview → Needs you → Awaiting approval** in Bitig for the created task. Confirm that the title, description, priority, and labels reflect the mapping before enabling production events.

Disabled webhooks return `403`; an invalid token returns `404`. If delivery fails, verify the URL, enabled state, JSON shape, and mapping paths without exposing the secret in logs.

## 4. Rotate the token

Rotate the token from the webhook settings when it may have been exposed or as part of credential maintenance. Rotation invalidates the old URL immediately. Update the sender with the newly issued URL and test it; deliveries to the old URL fail. Coordinate the change to avoid a gap in production event delivery.

Review incoming tasks regularly and approve only useful work. Until approved, an agent cannot start or complete a webhook-created task. See [Human in the Loop](/docs/features/human-in-the-loop) and [Tasks and Hierarchy](/docs/features/tasks-and-hierarchy).
