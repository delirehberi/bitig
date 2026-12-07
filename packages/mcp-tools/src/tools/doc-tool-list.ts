/**
 * Renders the generated MCP tool reference sections for `README.md` and `docs/architecture.md`
 * from the registered `McpServer` tool definitions so documentation cannot drift from `register.ts`.
 */

const MCP_DOCS_BEGIN = "<!-- BEGIN GENERATED MCP TOOLS -->";
const MCP_DOCS_END = "<!-- END GENERATED MCP TOOLS -->";

export interface DocToolEntry {
  readonly name: string;
  readonly description?: string | undefined;
}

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
] as const;

const CATEGORY_RULES: readonly { readonly label: (typeof CATEGORY_ORDER)[number]; readonly pattern: RegExp }[] = [
  { label: "Projects", pattern: /_projects?$/ },
  { label: "Comments & Checkpoints", pattern: /_(?:comments?|checkpoints?)$/ },
  { label: "Attachments", pattern: /_attachments?$/ },
  { label: "Webhooks", pattern: /_webhooks?$/ },
  { label: "T3 Orchestration & Hierarchy", pattern: /(?:t3|children|child_merge|hierarchy)/ },
  { label: "Run Profiles", pattern: /run_(?:levels|profile)/ },
  { label: "Work Queues", pattern: /(?:work_queues?|queue_tasks)/ },
];

function summarizeToolDescription(description = ""): string {
  const firstSentence =
    description
      .trim()
      .split(/(?<!\be\.g|\bi\.e)\.\s+/)[0]
      ?.trim() ?? "";
  if (firstSentence.length === 0) return "";
  return firstSentence.endsWith(".") ? firstSentence : `${firstSentence}.`;
}

function categoryForTool(name: string): (typeof CATEGORY_ORDER)[number] {
  return CATEGORY_RULES.find((rule) => rule.pattern.test(name))?.label ?? DEFAULT_CATEGORY;
}

export function formatReadmeMcpToolsBlock(tools: readonly DocToolEntry[]): string {
  const lines = tools.map(
    (tool, index) => `${String(index + 1)}. \`${tool.name}\` - ${summarizeToolDescription(tool.description)}`,
  );
  return [MCP_DOCS_BEGIN, ...lines, MCP_DOCS_END].join("\n");
}

export function formatArchitectureMcpToolsBlock(tools: readonly DocToolEntry[]): string {
  const grouped = new Map<string, string[]>();
  for (const label of CATEGORY_ORDER) grouped.set(label, []);
  for (const tool of tools) {
    grouped.get(categoryForTool(tool.name))?.push(`\`${tool.name}\``);
  }
  const bullets = CATEGORY_ORDER.flatMap((label) => {
    const names = grouped.get(label) ?? [];
    return names.length > 0 ? [`- **${label}:** ${names.join(", ")}`] : [];
  });
  return [MCP_DOCS_BEGIN, ...bullets, MCP_DOCS_END].join("\n");
}

export function extractGeneratedMcpBlock(markdown: string, fileLabel: string): string {
  const start = markdown.indexOf(MCP_DOCS_BEGIN);
  const end = markdown.indexOf(MCP_DOCS_END);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`Missing ${MCP_DOCS_BEGIN} ... ${MCP_DOCS_END} markers in ${fileLabel}`);
  }
  return markdown.slice(start, end + MCP_DOCS_END.length);
}
