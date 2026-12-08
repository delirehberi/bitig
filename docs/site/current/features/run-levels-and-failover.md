---
title: Run levels and provider failover
description: Choose task run levels, confirm host model mappings, use router suggestions, and recover from provider limits.
section: features
order: 60
summary: Configure organisation run levels and per-host model choices, then understand how Bitig retries and switches providers.
keywords:
  - run levels
  - model routing
  - AI router
  - provider failover
  - cooldown
---

Run levels let an organisation describe the amount of model capacity a task needs. Bitig resolves each level to a T3 model on the selected host, then can switch among confirmed providers when a provider is limited or temporarily unavailable.

## Configure organisation run levels

An organisation owner manages levels in **Settings → Organisation → Task Levels**. A level has a key, label, description, order, and model selection. New organisations start with `cheap`, `standard`, and `strong`; owners can rename or reorder them, add levels, or remove an unused level. If a removed level is still used by tasks or project defaults, choose a replacement so Bitig can update those references.

Members and agents can read the configured levels with MCP `list_run_levels`. Use the descriptions to choose a level that fits the task. A task can receive a level and optional effort in its run profile; a project can set a default level for tasks without a profile. A manual profile set by a person takes precedence over agent and router suggestions.

## Confirm model mappings for each host

In **Settings → Organisation → Model levels**, choose the organisation-wide default or a connected T3 host. Map each level to a model and supported options such as `effort` or `reasoningEffort`. Bitig validates selections against that host's available model capabilities. A host-specific mapping overrides the organisation default for that host.

Models listed in the grid are not available for failover until confirmed. Suggestions for newly available models are only proposals: confirm, reject, or move each model, then set that host's **Failover order**. The default order is Claude, then OpenAI, then Gemini; the host's saved order takes precedence. A level needs confirmed models from at least two providers for a provider switch. With only one confirmed provider, a run waits for that provider to recover.

## Ask the AI router for a run profile

When AI routing is configured, an owner or agent can request a task profile with **Suggest** or MCP `suggest_run_profile({ taskId })`. Bitig sends task details, labels, checklist text, relevant project settings, and a compact repository directory map to the router. The router returns a level, optional effort, touched paths, parallel-safety choice, reason, and confidence. It selects a level, never a provider or model.

A suggestion below the configured confidence threshold, an invalid response, or an unreachable router does not block work. Bitig leaves the profile unchanged and uses the project's default level when resolving a run. The router cannot replace a profile that a person set manually. For role-based task defaults, see [Roles and workflows](/docs/features/roles-and-workflows).

## How a run gets its model

At launch, Bitig applies an explicit model or level chosen for that run first, then the task's saved run profile, then the project's default level. If none resolves to a mapping for the selected host, T3 uses its own default. A one-run choice does not overwrite the stored task profile.

Before launch, Bitig checks whether the selected provider is usable on that host. If it is limited or degraded, Bitig chooses an equivalent confirmed model according to the host's level map and failover order. The run records its resolved provider, model, options, and level so the task timeline shows what was used.

## When a provider fails

Bitig handles provider limits and temporary errors per host:

- If a run stops because of a provider usage limit, Bitig records the provider's reset time and switches to the next confirmed model allowed for that level. If T3 gives no reset time, Bitig uses a five-hour limit window.
- After a temporary provider error, Bitig retries the same model once after 30 seconds. A second consecutive temporary error marks that provider degraded for 15 minutes and triggers a switch when another confirmed provider is available.
- Repeated transient failovers without task progress are bounded. After three, Bitig pauses and asks for a person instead of continuing an error loop.
- Provider limits and cooldowns appear in **Settings → Provider Health**. A task's status and comments show when Bitig switched providers or paused for a reset.

A run waiting for a provider remains `limited`. Bitig resumes it when its retry or reset time arrives and a provider slot is available. **Resume now** retries immediately. **Continue on …** moves a `limited`, `failed`, or `stopped` run to a confirmed model at its level or higher. Paused runs continue to belong to their task and queue; they are not reported as completed work.

Turn off T3's **auto resume at reset** setting on every connected host. Bitig owns the retry schedule and needs T3 to leave limited runs paused until Bitig resumes them.

For host connections and project mappings, see [T3 orchestration](/docs/features/t3-orchestration). For the detailed implementation and work queue behavior, see the repository's `docs/run-orchestration.md`.
