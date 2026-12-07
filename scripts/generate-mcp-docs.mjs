// Regenerates the MCP tool lists in README.md and docs/architecture.md from
// packages/mcp-tools/src/tools/__snapshots__/tool-list.json (which Vitest keeps
// in lockstep with registerBitigTools in packages/mcp-tools/src/register.ts).
//
// Usage: node scripts/generate-mcp-docs.mjs [--check]
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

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

const CATEGORY_RULES = [
  { label: "Projects", pattern: /_projects?$/ },
  { label: "Comments & Checkpoints", pattern: /_(?:comments?|checkpoints?)$/ },
  { label: "Attachments", pattern: /_attachments?$/ },
  { label: "Webhooks", pattern: /_webhooks?$/ },
  { label: "T3 Orchestration & Hierarchy", pattern: /(?:t3|children|child_merge|hierarchy)/ },
  { label: "Run Profiles", pattern: /run_(?:levels|profile)/ },
  { label: "Work Queues", pattern: /(?:work_queues?|queue_tasks)/ },
];

const SNAPSHOT_PATH = fileURLToPath(
  new URL("../packages/mcp-tools/src/tools/__snapshots__/tool-list.json", import.meta.url),
);
const README_PATH = fileURLToPath(new URL("../README.md", import.meta.url));
const ARCH_PATH = fileURLToPath(new URL("../docs/architecture.md", import.meta.url));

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

const targets = [
  { path: README_PATH, label: "README.md", block: formatReadmeBlock(tools) },
  { path: ARCH_PATH, label: "docs/architecture.md", block: formatArchitectureBlock(tools) },
];

let drifted = false;
for (const target of targets) {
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

if (drifted) process.exit(1);
