import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  buildT3LaunchPrompt,
  ROLE_TEMPLATE_SEEDS,
  UMBRELLA_RUN_TOOLS,
  type RoleTemplateSeed,
  type Task,
} from "@bitig/core";
import { TEST_MCP_AUTH_HEADER } from "../test/constants";
import { createApp } from "./index";
import { ALWAYS_ALLOWED_RUN_TOOLS } from "./mcp-tool-authorization";

const app = createApp({});
const PROJECT_MANAGER_SLUG = "project-manager";
/** Snake-case words in a launch prompt; Bitig tool names are all snake case. */
const SNAKE_CASE_WORD = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g;
const ToolsListResponseSchema = z.object({
  result: z.object({ tools: z.array(z.object({ name: z.string() })) }),
});

const TASK: Task = {
  id: "0196ed60-0000-7000-8000-000000000001",
  projectId: "0196ed60-0000-7000-8000-000000000002",
  title: "Policy fixture",
  description: "",
  status: "todo",
  isPublic: false,
  checklist: [],
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
};
const RUN_ID = "0196ed60-0000-7000-8000-000000000099";

/** The standalone run prompt and a child-session prompt, which a role may be launched with. */
const LAUNCH_PROMPTS: readonly string[] = [
  buildT3LaunchPrompt({ task: TASK, taskCode: "BIT-1", gitMetadataRunId: RUN_ID }).prompt,
  buildT3LaunchPrompt({ task: TASK, taskCode: "BIT-2", gitMetadataRunId: RUN_ID, parentTaskCode: "BIT-1" }).prompt,
];

async function listRegisteredToolNames(): Promise<Set<string>> {
  const response = await app.request(
    "https://bitig.test/mcp",
    {
      method: "POST",
      headers: {
        Authorization: TEST_MCP_AUTH_HEADER,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    },
    env,
  );
  const dataLine = (await response.text()).split("\n").find((line) => line.startsWith("data: "));
  if (!dataLine) throw new Error("tools/list returned no event data");
  const parsed = ToolsListResponseSchema.parse(JSON.parse(dataLine.slice("data: ".length)));
  return new Set(parsed.result.tools.map((tool) => tool.name));
}

function roleCanCall(seed: RoleTemplateSeed, tool: string): boolean {
  return ALWAYS_ALLOWED_RUN_TOOLS.has(tool) || seed.content.toolAllowlist.includes(tool);
}

function projectManager(): RoleTemplateSeed {
  const seed = ROLE_TEMPLATE_SEEDS.find((candidate) => candidate.slug === PROJECT_MANAGER_SLUG);
  if (!seed) throw new Error("Project Manager role seed is missing");
  return seed;
}

async function bitigToolsNamedByLaunchPrompts(): Promise<Set<string>> {
  const registered = await listRegisteredToolNames();
  const named = LAUNCH_PROMPTS.flatMap((prompt) => prompt.match(SNAKE_CASE_WORD) ?? []);
  return new Set(named.filter((word) => registered.has(word)));
}

describe("launch prompt tool requirements", () => {
  it("names the umbrella tools it asks umbrella runs to call", async () => {
    const named = await bitigToolsNamedByLaunchPrompts();
    expect([...named]).toEqual(expect.arrayContaining([...UMBRELLA_RUN_TOOLS]));
  });

  it.each(ROLE_TEMPLATE_SEEDS.map((seed) => [seed.slug, seed] as const))(
    "%s can call every non-umbrella tool a launch prompt names",
    async (_slug, seed) => {
      const named = await bitigToolsNamedByLaunchPrompts();
      const uncallable = [...named].filter((tool) => !UMBRELLA_RUN_TOOLS.includes(tool) && !roleCanCall(seed, tool));
      expect(uncallable).toEqual([]);
    },
  );

  it("lets Project Manager call every umbrella tool", () => {
    const seed = projectManager();
    const uncallable = UMBRELLA_RUN_TOOLS.filter((tool) => !roleCanCall(seed, tool));
    expect(uncallable).toEqual([]);
  });
});
