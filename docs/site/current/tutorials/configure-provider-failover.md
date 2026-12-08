---
title: Configure Provider Failover
description: Turn off T3 auto-resume, map run levels to multiple providers, and configure provider failover for connected hosts.
section: tutorials
order: 30
summary: Configure host model mappings and failover order so Bitig can pause and resume runs around provider limits.
keywords:
  - provider failover
  - run levels
  - T3
  - model mapping
  - provider health
---

Bitig can switch a task to another confirmed provider when a connected T3 host reports a limit or temporary outage. Each run level needs confirmed model choices from at least two providers on that host for a provider switch to be possible.

## 1. Turn off T3 auto-resume

On every T3 host that Bitig orchestrates, turn off **auto resume at reset**. Bitig manages the retry schedule; leaving T3's own reset resume enabled can cause the same run to resume outside Bitig's provider selection. See [T3 Orchestration](/docs/features/t3-orchestration).

## 2. Map levels to models from two providers

As an organisation owner, open **Settings → Organisation → Model levels**. Select a connected host and map each needed level (for example, `cheap`, `standard`, and `strong`) to a model that host supports. Add another mapping from a different provider for each level that should fail over. Confirm the models in the grid; unconfirmed suggestions cannot be used for failover.

Model mappings are host-specific, with the organisation-wide map as a default. Set supported options, such as reasoning effort, only when the selected model offers them. See [Run Levels and Provider Failover](/docs/features/run-levels-and-failover) and [Worker configuration](/docs/reference/configuration).

## 3. Set the provider order

For the selected host, set **Failover order** to the sequence you want Bitig to try. Without a saved order, Bitig uses its default provider-family order among providers the host lists. The saved order takes precedence. A fallback must have a confirmed model for the task's resolved level; providers with no matching model are skipped.

## 4. Understand pauses and resumes

When T3 reports a usage limit, Bitig records the reset time and chooses the next confirmed model allowed for that level. If no reset time is supplied, Bitig uses a five-hour window. For a temporary error, Bitig retries the same model once after 30 seconds; a second consecutive temporary error marks the provider degraded for 15 minutes and can trigger a switch.

When no usable provider is available, the run remains `limited` and paused with its task. Bitig resumes it when its retry or reset time arrives and capacity is available. **Resume now** retries immediately. **Continue on …** moves a limited, failed, or stopped run to a confirmed model at the same or a higher level. After repeated transient failures without progress, Bitig pauses for a person instead of looping indefinitely.

Review provider cooldowns under **Settings → Provider Health** and check the task timeline for switch or pause details. For task-level selection and profiles, see [Tasks and Hierarchy](/docs/features/tasks-and-hierarchy).
