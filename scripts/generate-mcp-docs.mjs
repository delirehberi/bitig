// Regenerates the MCP tool lists in README.md and docs/architecture.md, plus the
// full auto-generated reference page at docs/site/current/reference/mcp-tools.md,
// from packages/mcp-tools/src/tools/__snapshots__/tool-list.json (which Vitest keeps
// in lockstep with registerBitigTools in packages/mcp-tools/src/register.ts).
//
// Usage: node scripts/generate-mcp-docs.mjs [--check]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import prettier from "prettier";

const BEGIN = "<!-- BEGIN GENERATED MCP TOOLS -->";
const END = "<!-- END GENERATED MCP TOOLS -->";
const DEFAULT_CATEGORY = "Tasks, Plans & Run Timeline";

const CATEGORY_ORDER = [
  "Projects",
  DEFAULT_CATEGORY,
  "Comments & Checkpoints",
  "Attachments",
  "Webhooks",
  "T3 Orchestration & Hierarchy",
  "Run Profiles",
  "Work Queues",
];

const CATEGORY_DESCRIPTIONS = {
  Projects:
    "Create, inspect, update, archive, and delete projects, generate `.bitig` workspace links, and bind project folders on connected T3 Code hosts.",
  [DEFAULT_CATEGORY]:
    "Manage tasks by UUIDv7 or short ticket code (`BIT-12`), pick up prioritized work, maintain checklist execution plans, record verification checks, and request human approval.",
  "Comments & Checkpoints":
    "Record durable Markdown discussion threads and save or resume structured step-by-step agent execution checkpoints.",
  Attachments: "Attach, list, inspect, and remove UTF-8 text documents or base64-encoded binary files on tasks.",
  Webhooks:
    "Configure incoming project webhooks (generic JSON, Sentry, Jira, and GitHub) and rotate webhook delivery tokens.",
  "T3 Orchestration & Hierarchy":
    "Launch isolated T3 Code threads and parallel child batches, report Git branch/commit/diff metadata and child merges, and audit legacy parent-child hierarchies.",
  "Run Profiles":
    "Inspect organisation run levels and invoke or inspect model-routing run profiles (`level`, `effort`, `touches`, `parallelSafe`).",
  "Work Queues":
    "Preview and enqueue multi-task, dependency-aware work queues across projects, lanes, and execution waves.",
};

const CATEGORY_RULES = [
  { label: "Projects", pattern: /_projects?$/ },
  { label: "Comments & Checkpoints", pattern: /_(?:comments?|checkpoints?)$/ },
  { label: "Attachments", pattern: /_attachments?$/ },
  { label: "Webhooks", pattern: /_webhooks?$/ },
  { label: "T3 Orchestration & Hierarchy", pattern: /(?:t3|children|child_merge|hierarchy)/ },
  { label: "Run Profiles", pattern: /run_(?:levels|profile)/ },
  { label: "Work Queues", pattern: /(?:work_queues?|queue_tasks)/ },
];

const CLOUDFLARE_CALLBACK_ONLY_TOOLS = new Map([
  [
    "report_checks",
    "Registered on both transports; requires Cloudflare `/mcp` run-timeline callbacks (`Run timelines are not configured on this server` on local STDIO).",
  ],
  [
    "request_approval",
    "Registered on both transports; requires Cloudflare `/mcp` approval-gate callbacks (`Approval requests are not configured on this server` on local STDIO).",
  ],
  [
    "report_t3_git_metadata",
    "Registered on both transports; requires Cloudflare `/mcp` T3 run tracking (`T3 metadata reporting is not configured on this server` on local STDIO).",
  ],
  [
    "report_child_merge",
    "Registered on both transports; requires Cloudflare `/mcp` umbrella orchestration (`T3 child merge reporting is not configured on this server` on local STDIO).",
  ],
  [
    "start_t3_thread",
    "Registered on both transports; requires Cloudflare `/mcp` with a connected T3 Code host (`T3 integration is not configured on this server` on local STDIO).",
  ],
  [
    "start_ready_children",
    "Registered on both transports; requires Cloudflare `/mcp` with a connected T3 Code host (`T3 integration is not configured on this server` on local STDIO).",
  ],
  [
    "plan_work_queue",
    "Registered on both transports; requires Cloudflare `/mcp` work-queue planner callbacks (`Work queues are not configured on this server` on local STDIO).",
  ],
  [
    "queue_tasks",
    "Registered on both transports; requires Cloudflare `/mcp` work-queue execution callbacks (`Work queues are not configured on this server` on local STDIO).",
  ],
  [
    "list_work_queues",
    "Registered on both transports; requires Cloudflare `/mcp` work-queue store callbacks (`Work queues are not configured on this server` on local STDIO).",
  ],
]);

const TOOL_USAGE_NOTES = new Map([
  [
    "create_project",
    "Local STDIO creates `_project.yaml` and returns `bitig_file_content` for `.bitig`; passing `workspaceRoot` / `hostId` requires Cloudflare `/mcp` with a connected T3 host.",
  ],
  [
    "update_project",
    "Metadata updates work on both transports; attaching or detaching `workspaceRoot` / `hostId` requires Cloudflare `/mcp` with a connected T3 host.",
  ],
  [
    "add_task",
    "Accepts project UUIDv7 or project key (`BIT`) for `projectId`. On Cloudflare `/mcp`, `roleId` routes the task to an organisation agent role and `runProfile` persists in D1; on local STDIO, `runProfile` uses an in-memory session fallback.",
  ],
  [
    "update_task",
    "Agents cannot clear `pendingApproval` or move blocked tasks (`dependsOn` unfinished) to `in_progress` or `done`. Never move finished work to `archived` — humans archive reviewed tasks.",
  ],
  [
    "set_plan",
    "Only writes when the task's checklist is currently empty; refuses to overwrite an existing person- or agent-authored checklist.",
  ],
  [
    "set_plan_step",
    '`index` is 1-based (`1..N`). Passing `status: "skipped"` stamps completion and records `note` as an agent comment on the task.',
  ],
  ["complete_task", "Idempotent; refused if the task has `pendingApproval: true` or unfinished tasks in `dependsOn`."],
  [
    "add_attachment",
    "Pass UTF-8 text in `content` for text/Markdown files or base64 bytes in `data` for images and binary files. Stored in `<taskId>.files/` locally or D1 + R2 (`ATTACHMENTS`) on Cloudflare.",
  ],
  [
    "create_webhook",
    "Webhook definitions persist in `_webhooks/<id>.yaml` locally and in D1 on Cloudflare; receiving live `POST /webhooks/<token>` deliveries requires `@bitig/worker`.",
  ],
  [
    "list_legacy_hierarchy_inventory",
    "Works on both transports: scans mentions, checklists, and reverse dependencies locally, and additionally includes D1 T3 run ancestry on Cloudflare `/mcp`.",
  ],
  [
    "list_run_levels",
    "Returns `DEFAULT_RUN_LEVELS` on local STDIO and the organisation's configured run levels (with mapped model selections) on Cloudflare `/mcp`.",
  ],
  [
    "suggest_run_profile",
    "On local STDIO (or when the AI router is disabled), returns `routerEnabled: false` with the current resolved profile without making network calls; on Cloudflare `/mcp`, invokes the organisation's AI router.",
  ],
]);

const SNAPSHOT_PATH = fileURLToPath(
  new URL("../packages/mcp-tools/src/tools/__snapshots__/tool-list.json", import.meta.url),
);
const README_PATH = fileURLToPath(new URL("../README.md", import.meta.url));
const ARCH_PATH = fileURLToPath(new URL("../docs/architecture.md", import.meta.url));
const MCP_REF_PATH = fileURLToPath(new URL("../docs/site/current/reference/mcp-tools.md", import.meta.url));

function summarize(description = "") {
  const first =
    description
      .trim()
      .split(/(?<!\be\.g|\bi\.e)\.\s+/)[0]
      ?.trim() ?? "";
  if (first.length === 0) return "";
  return first.endsWith(".") ? first : `${first}.`;
}

function categoryFor(name) {
  return CATEGORY_RULES.find((rule) => rule.pattern.test(name))?.label ?? DEFAULT_CATEGORY;
}

function slugifyHeading(label) {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function formatReadmeBlock(tools) {
  const lines = tools.map((tool, index) => `${String(index + 1)}. \`${tool.name}\` - ${summarize(tool.description)}`);
  return [BEGIN, ...lines, END].join("\n");
}

function formatArchitectureBlock(tools) {
  const grouped = new Map(CATEGORY_ORDER.map((label) => [label, []]));
  for (const tool of tools) {
    grouped.get(categoryFor(tool.name)).push(`\`${tool.name}\``);
  }
  const bullets = CATEGORY_ORDER.flatMap((label) => {
    const names = grouped.get(label);
    return names.length > 0 ? [`- **${label}:** ${names.join(", ")}`] : [];
  });
  return [BEGIN, ...bullets, END].join("\n");
}

function describeSchemaType(schema) {
  if (!schema || typeof schema !== "object") return "unknown";
  if (Array.isArray(schema.enum)) {
    return schema.enum.map((val) => JSON.stringify(val)).join(" | ");
  }
  if (Array.isArray(schema.anyOf)) {
    const parts = schema.anyOf.map((branch) => describeSchemaType(branch));
    return [...new Set(parts)].join(" | ");
  }
  if (Array.isArray(schema.type)) {
    return schema.type.join(" | ");
  }
  if (schema.type === "array") {
    const itemType = schema.items ? describeSchemaType(schema.items) : "unknown";
    const wrapped = itemType.includes(" | ") ? `(${itemType})[]` : `${itemType}[]`;
    return wrapped;
  }
  if (schema.type === "object") {
    const keys = Object.keys(schema.properties ?? {});
    if (keys.length > 0 && keys.length <= 5) {
      return `object ({ ${keys.join(", ")} })`;
    }
    return "object";
  }
  if (schema.type === "string" && schema.format === "uuid") {
    return "string (UUIDv7)";
  }
  if (schema.type === "string" && schema.format === "date") {
    return "string (YYYY-MM-DD)";
  }
  if (schema.type === "string" && schema.format === "uri") {
    return "string (URI)";
  }
  return typeof schema.type === "string" ? schema.type : "unknown";
}

function describeSchemaConstraints(schema) {
  if (!schema || typeof schema !== "object") return "";
  const primary = Array.isArray(schema.anyOf)
    ? (schema.anyOf.find((branch) => branch?.type !== "null") ?? schema)
    : schema;

  const hints = [];
  if (typeof primary.minLength === "number" && typeof primary.maxLength === "number") {
    hints.push(`Length ${String(primary.minLength)}–${String(primary.maxLength)}.`);
  } else if (typeof primary.maxLength === "number") {
    hints.push(`Max length ${String(primary.maxLength)}.`);
  }
  if (typeof primary.minimum === "number") {
    if (typeof primary.maximum === "number" && primary.maximum < 9007199254740991) {
      hints.push(`Range ${String(primary.minimum)}–${String(primary.maximum)}.`);
    } else {
      hints.push(`Minimum ${String(primary.minimum)}.`);
    }
  }
  if (typeof primary.maxItems === "number") {
    hints.push(`Up to ${String(primary.maxItems)} items.`);
  }
  if (primary.type === "object" && primary.properties) {
    const req = new Set(primary.required ?? []);
    const fields = Object.keys(primary.properties).map((key) =>
      req.has(key) ? `\`${key}\` (required)` : `\`${key}\``,
    );
    hints.push(`Fields: ${fields.join(", ")}.`);
  }
  return hints.join(" ");
}

function escapeTableCell(text) {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function formatAnnotations(annotations = {}) {
  const badges = [];
  if (annotations.readOnlyHint === true) badges.push("`readOnlyHint`");
  if (annotations.idempotentHint === true) badges.push("`idempotentHint`");
  if (annotations.destructiveHint === true) badges.push("`destructiveHint`");
  return badges.length > 0 ? badges.join(", ") : "Mutating";
}

function formatAvailability(toolName) {
  if (CLOUDFLARE_CALLBACK_ONLY_TOOLS.has(toolName)) {
    return "Cloudflare `/mcp` (registered on local STDIO; requires Worker callbacks)";
  }
  if (toolName === "create_project" || toolName === "update_project") {
    return "Local STDIO & Cloudflare `/mcp` (T3 host binding fields require Cloudflare `/mcp`)";
  }
  if (toolName === "suggest_run_profile") {
    return "Local STDIO (fallback resolution) & Cloudflare `/mcp` (AI router)";
  }
  return "Local STDIO & Cloudflare `/mcp`";
}

function formatParametersTable(inputSchema) {
  const properties = inputSchema?.properties ?? {};
  const entries = Object.entries(properties);
  if (entries.length === 0) {
    return "_Takes no parameters._";
  }
  const required = new Set(inputSchema?.required ?? []);
  const header = ["| Parameter | Type | Required | Description |", "| :--- | :--- | :--- | :--- |"];
  const rows = entries.map(([paramName, propSchema]) => {
    const typeCell = `\`${escapeTableCell(describeSchemaType(propSchema))}\``;
    const reqCell = required.has(paramName) ? "Yes" : "No";
    const baseDesc = (propSchema.description ?? "").trim();
    const constraints = describeSchemaConstraints(propSchema);
    const combinedDesc = [baseDesc, baseDesc.length === 0 || propSchema.type === "object" ? constraints : ""]
      .filter(Boolean)
      .join(" ");
    const descCell = escapeTableCell(combinedDesc || "See schema type.");
    return `| \`${paramName}\` | ${typeCell} | ${reqCell} | ${descCell} |`;
  });
  return [...header, ...rows].join("\n");
}

function formatToolSection(tool) {
  const lines = [
    `### \`${tool.name}\``,
    "",
    tool.description?.trim() ?? "",
    "",
    `- **Availability:** ${formatAvailability(tool.name)}`,
    `- **MCP Annotations:** ${formatAnnotations(tool.annotations)}`,
  ];
  const callbackNote = CLOUDFLARE_CALLBACK_ONLY_TOOLS.get(tool.name);
  const usageNote = TOOL_USAGE_NOTES.get(tool.name);
  if (callbackNote) {
    lines.push(`- **Transport Note:** ${callbackNote}`);
  } else if (usageNote) {
    lines.push(`- **Usage Note:** ${usageNote}`);
  }
  lines.push("", formatParametersTable(tool.inputSchema));
  return lines.join("\n");
}

function formatMcpReferenceDoc(tools) {
  const grouped = new Map(CATEGORY_ORDER.map((label) => [label, []]));
  for (const tool of tools) {
    grouped.get(categoryFor(tool.name)).push(tool);
  }

  const categorySummaryRows = CATEGORY_ORDER.map((label) => {
    const list = grouped.get(label) ?? [];
    const anchor = slugifyHeading(label);
    const toolNames = list.map((t) => `\`${t.name}\``).join(", ");
    return `| [${label}](#${anchor}) | ${String(list.length)} | ${toolNames} |`;
  });

  const categorySections = CATEGORY_ORDER.flatMap((label) => {
    const list = grouped.get(label) ?? [];
    if (list.length === 0) return [];
    return [
      `## ${label}`,
      "",
      CATEGORY_DESCRIPTIONS[label],
      "",
      list.map((tool) => formatToolSection(tool)).join("\n\n"),
    ];
  });

  return [
    "---",
    "title: MCP Tools Reference",
    "description: Auto-generated reference for every Bitig Model Context Protocol (MCP) tool, grouped by category with parameters, annotations, usage notes, and local STDIO versus Cloudflare /mcp availability.",
    "section: reference",
    "order: 10",
    "summary: Complete reference for Bitig MCP tools across local STDIO (bitig mcp) and Cloudflare Streamable HTTP (/mcp), auto-generated from the registered MCP tool schema snapshot.",
    "keywords:",
    "  - mcp",
    "  - tools",
    "  - reference",
    "  - stdio",
    "  - streamable-http",
    "  - t3",
    "  - checkpoints",
    "---",
    "",
    "<!-- AUTO-GENERATED by scripts/generate-mcp-docs.mjs from packages/mcp-tools/src/tools/__snapshots__/tool-list.json. Do not edit by hand; run: pnpm --filter @bitig/mcp-tools run generate-docs -->",
    "",
    `Bitig exposes **${String(tools.length)} shared MCP tools** from \`@bitig/mcp-tools\` across both the local STDIO server (\`bitig mcp\`) and the Cloudflare Worker Streamable HTTP endpoint (\`/mcp\`), plus **5 Cloudflare Worker extension tools** for role handoffs, organisation roles, and hybrid project memory. Return to [Bitig Documentation](/docs) for deployment mode overviews.`,
    "",
    "> Regenerate this page after changing any tool registration in `packages/mcp-tools` with `pnpm --filter @bitig/mcp-tools run generate-docs`. Freshness is enforced in `make test` via `node scripts/generate-mcp-docs.mjs --check`.",
    "",
    "## Transport Availability",
    "",
    "| Capability | Local STDIO (`bitig mcp`) | Cloudflare Streamable HTTP (`POST /mcp`) |",
    "| :--- | :--- | :--- |",
    "| **Transport & Auth** | JSON-RPC over local `stdin`/`stdout` (no network or token required) | Stateless Streamable HTTP authenticated via `Bearer btg_...` (with optional `X-Bitig-Org`), managed MCP token, or run-scoped MCP token |",
    "| **Storage Backend** | `MarkdownStorage` in `~/.local/share/bitig/` (plain `.md` / `.yaml` files) | `D1Storage` on Cloudflare D1 + optional R2 `ATTACHMENTS` bucket |",
    "| **Core CRUD, Plans, Comments, Checkpoints, Attachments & Webhooks** | Full offline support | Full multi-tenant support with role-based authorization |",
    "| **T3 Orchestration, Run Timelines, Approval Requests & Work Queues** | Tools are registered for schema parity; calls return a `not configured on this server` error | Active when connected to a T3 Code host and Worker D1 stores |",
    "| **Worker Extension Tools (`handoff_task`, `list_org_roles`, `memory_*`)** | Not registered | Registered per request on `@bitig/worker` |",
    "",
    "### Calling Conventions",
    "",
    "- **Ticket codes & UUIDv7s:** Every task reference parameter (`id`, `taskId`, `task`, `parentTaskId`, `childTaskId`, `parentId`, `dependsOn`) accepts either a short ticket code such as `BIT-12` or a UUIDv7. Every `projectId` filter or target accepts either a project key (`BIT`) or a project UUIDv7 (`update_project` and `delete_project` take the project's UUIDv7 `id`).",
    "- **Human gates:** Agents cannot start or complete tasks with `pendingApproval: true`, unfinished tasks in `dependsOn`, or `archived` status over MCP. Never move completed tasks to `archived` — humans review `done` tasks and archive them.",
    "- **Role tool allowlists (Cloudflare `/mcp`):** When a run is bound to an organisation agent role, `@bitig/worker` enforces that role's effective `tool_allowlist` before dispatching any `tools/call` batch (`memory_search`, `memory_get`, `memory_verify`, and `request_approval` are always permitted).",
    "",
    "## Tool Categories",
    "",
    "| Category | Tools | Registered Names |",
    "| :--- | :--- | :--- |",
    ...categorySummaryRows,
    "| [Cloudflare Worker Extension Tools](#cloudflare-worker-extension-tools) | 5 | `handoff_task`, `list_org_roles`, `memory_search`, `memory_get`, `memory_verify` |",
    "",
    ...categorySections,
    "",
    "## Cloudflare Worker Extension Tools",
    "",
    "In addition to the shared `@bitig/mcp-tools` snapshot above, `@bitig/worker` registers five organisation- and memory-scoped tools on `POST /mcp` (`apps/worker/src/routes/mcp.ts`). These tools require Cloudflare D1 (and optional Vectorize + Workers AI bindings for semantic memory search) and are not registered by `bitig mcp` on local STDIO.",
    "",
    "### `handoff_task`",
    "",
    "Save a role run's structured handoff packet and uncurated learnings to task history without completing the task. When automatic handoffs are enabled for the organisation, Bitig validates the suggested next role against the current role's allowed transitions and starts the next role run (or sets `needsHuman`). Save your checkpoint and Git metadata before calling `handoff_task`, then end your turn.",
    "",
    "- **Availability:** Cloudflare `/mcp` only (enabled via `RegisterBitigToolsOptions.handoffTask`)",
    "- **MCP Annotations:** Mutating",
    "",
    "| Parameter | Type | Required | Description |",
    "| :--- | :--- | :--- | :--- |",
    "| `taskId` | `string` | Yes | Task ID or ticket code (e.g. `BIT-12`) receiving the handoff packet. |",
    "| `packet` | `object` | Yes | Validated `HandoffPacketSchema` payload including summary, artifacts, next-role suggestion, and uncurated learnings. |",
    "",
    "### `list_org_roles`",
    "",
    "List the authenticated organisation's agent roles: each global role template with organisation overrides applied, autonomy settings, budget limits, tool allowlist, and any pending template update diff.",
    "",
    "- **Availability:** Cloudflare `/mcp` only",
    "- **MCP Annotations:** `readOnlyHint`",
    "",
    "_Takes no parameters._",
    "",
    "### `memory_search`",
    "",
    "Hybrid keyword (D1 FTS5) and semantic (Cloudflare Vectorize + Workers AI) search over the current project's memory, merged with reciprocal rank fusion (RRF). Always scoped to the current run or task's project and role; includes entry status so agents see entries marked `needs_verify`.",
    "",
    "- **Availability:** Cloudflare `/mcp` only (always allowed alongside any active role `tool_allowlist`)",
    "- **MCP Annotations:** `readOnlyHint`",
    "",
    "| Parameter | Type | Required | Description |",
    "| :--- | :--- | :--- | :--- |",
    "| `query` | `string` | Yes | Search query: exact command, symbol, keyword, or paraphrased question. |",
    "| `kind` | `string` | No | Optional project memory kind filter (`ProjectMemoryKindSchema`). |",
    "| `tags` | `string[]` | No | Optional tags that every returned entry must include. |",
    "| `paths` | `string[]` | No | Optional repository file paths or globs; matches entries anchored to any listed path. |",
    "| `limit` | `integer` | No | Maximum number of entries to return (default `10`, max `50`). |",
    "| `runId` | `string` | No | Optional run ID when authenticating with an organisation token instead of a run token. |",
    "| `taskId` | `string` | No | Optional task ID or ticket code when authenticating with an organisation token instead of a run token. |",
    "",
    "### `memory_get`",
    "",
    "Fetch one project memory entry in full by ID, including Markdown body, file anchors, verification status, and provenance (`sourceTaskId`, `sourceRoleId`, `sourceCommit`), scoped to the caller's project and role.",
    "",
    "- **Availability:** Cloudflare `/mcp` only (always allowed alongside any active role `tool_allowlist`)",
    "- **MCP Annotations:** `readOnlyHint`",
    "",
    "| Parameter | Type | Required | Description |",
    "| :--- | :--- | :--- | :--- |",
    "| `id` | `string` | Yes | Project memory entry ID. |",
    "| `runId` | `string` | No | Optional run ID when authenticating with an organisation token instead of a run token. |",
    "| `taskId` | `string` | No | Optional task ID or ticket code when authenticating with an organisation token instead of a run token. |",
    "",
    "### `memory_verify`",
    "",
    "Confirm that a project memory entry you checked still matches the codebase, clearing `needs_verify` and stamping `verified_at` (and refreshing its Vectorize metadata when configured). Requires at least the `editor` organisation role.",
    "",
    "- **Availability:** Cloudflare `/mcp` only (always allowed alongside any active role `tool_allowlist`)",
    "- **MCP Annotations:** Mutating",
    "",
    "| Parameter | Type | Required | Description |",
    "| :--- | :--- | :--- | :--- |",
    "| `id` | `string` | Yes | Project memory entry ID to mark verified. |",
    "| `runId` | `string` | No | Optional run ID when authenticating with an organisation token instead of a run token. |",
    "| `taskId` | `string` | No | Optional task ID or ticket code when authenticating with an organisation token instead of a run token. |",
    "",
  ].join("\n");
}

function replaceBlock(content, nextBlock, label) {
  const start = content.indexOf(BEGIN);
  const end = content.indexOf(END);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`Missing ${BEGIN} ... ${END} markers in ${label}`);
  }
  return `${content.slice(0, start)}${nextBlock}${content.slice(end + END.length)}`;
}

const tools = JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8"));
const checkOnly = process.argv.includes("--check");

const blockTargets = [
  { path: README_PATH, label: "README.md", block: formatReadmeBlock(tools) },
  { path: ARCH_PATH, label: "docs/architecture.md", block: formatArchitectureBlock(tools) },
];

let drifted = false;
for (const target of blockTargets) {
  const current = readFileSync(target.path, "utf8");
  const updated = replaceBlock(current, target.block, target.label);
  if (updated !== current) {
    if (checkOnly) {
      console.error(
        `${target.label} is out of sync with packages/mcp-tools. Run: pnpm --filter @bitig/mcp-tools run generate-docs`,
      );
      drifted = true;
    } else {
      writeFileSync(target.path, updated, "utf8");
      console.log(`Updated ${target.label} (${String(tools.length)} MCP tools).`);
    }
  }
}

const prettierConfig = (await prettier.resolveConfig(MCP_REF_PATH)) ?? {};
const expectedRefDoc = await prettier.format(formatMcpReferenceDoc(tools), {
  ...prettierConfig,
  filepath: MCP_REF_PATH,
});
const currentRefDoc = existsSync(MCP_REF_PATH) ? readFileSync(MCP_REF_PATH, "utf8") : null;

if (currentRefDoc !== expectedRefDoc) {
  if (checkOnly) {
    console.error(
      "docs/site/current/reference/mcp-tools.md is out of sync with packages/mcp-tools. Run: pnpm --filter @bitig/mcp-tools run generate-docs",
    );
    drifted = true;
  } else {
    mkdirSync(dirname(MCP_REF_PATH), { recursive: true });
    writeFileSync(MCP_REF_PATH, expectedRefDoc, "utf8");
    console.log(`Updated docs/site/current/reference/mcp-tools.md (${String(tools.length)} MCP tools).`);
  }
}

if (drifted) process.exit(1);
