---
title: Embed a Feedback Form
description: Create a project feedback form, configure Turnstile and allowed origins, publish it, and triage submissions.
section: tutorials
order: 40
summary: Publish a feedback form as a direct link, iframe, or floating embed and review its submissions in Bitig.
keywords:
  - feedback form
  - Turnstile
  - embed.js
  - feedback widget
  - awaiting approval
---

Feedback forms let people outside your team submit ideas or reports. Each accepted submission becomes a task in **Awaiting approval** so a project member can review it before an agent works on it.

## 1. Create the form

Open the target project and choose its **Feedback** tab. Create a form with an internal name, a submitter-facing title, and the fields you want to collect, such as name, email, or category. Set the allowed website origins if you plan to embed it on another site. Copy the form's public ID and generated embed snippet from the form settings.

The public routes are `/f/:slug` and `/f/:slug/privacy`. See [Webhooks and Feedback Forms](/docs/features/webhooks-and-feedback) for form behavior and abuse protections.

## 2. Configure Turnstile

In the Worker deployment, configure the Turnstile site key as `TURNSTILE_SITE_KEY` and the matching secret as the `TURNSTILE_SECRET_KEY` Worker secret. Enable Turnstile for the form. Both keys must be set for verification to be active; keep the secret out of page source and version control. See [Worker Configuration](/docs/reference/configuration) and [Security](/docs/reference/security).

If you use an embedded form, set its allowed origins to the exact site origins that should host it. Test the form from an allowed origin after deployment.

## 3. Publish a link or embed

Share the direct URL with submitters:

```text
https://bitig.example.com/f/<slug>
```

For an inline form, use an iframe with the embed query parameter:

```html
<iframe src="https://bitig.example.com/f/<slug>?embed=1" title="Send feedback" loading="lazy"></iframe>
```

For a floating feedback button, add the `/embed.js` script to the host page:

```html
<script src="https://bitig.example.com/embed.js" data-form="<slug>" async></script>
```

Use the actual public ID in place of `<slug>`. Submit a test entry and confirm it appears in the project's feedback queue.

## 4. Triage submissions

Open **Overview → Needs you → Awaiting approval** to review incoming submissions. Inspect the title, description, and any contact details. Approve a useful submission to move it into the normal `todo` backlog, or reject spam and irrelevant submissions. Agents cannot approve submissions themselves.

After approval, assign dependencies, priority, labels, or a run profile as you would for any task. See [Human in the Loop](/docs/features/human-in-the-loop) and [Tasks and Hierarchy](/docs/features/tasks-and-hierarchy).
