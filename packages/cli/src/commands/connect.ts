import * as clack from "@clack/prompts";
import {
  ALL_AGENT_ADAPTERS,
  detectInstalledAgents,
  type AgentAdapter,
  type AgentContext,
  type AgentId,
} from "../agents";
import { authenticateAndSave } from "../auth";
import { installAgentSkills, resolveSkillMarkdown } from "../skills";
import { agentContext, type CliRuntimeDeps } from "./deps";

interface ConnectSummary {
  readonly configPath: string;
  readonly adapters: readonly AgentAdapter[];
  readonly configuredAgents: readonly string[];
  readonly installedSkillPaths: readonly string[];
}

/** `null` when the person cancels the selection. */
async function chooseAdapters(detected: readonly AgentAdapter[]): Promise<AgentAdapter[] | null> {
  const detectedIds = new Set(detected.map((d) => d.id));
  const chosenIds = await clack.multiselect<AgentId>({
    message: "Select coding agents to configure with Bitig MCP & skills:",
    options: ALL_AGENT_ADAPTERS.map((adapter) => ({
      value: adapter.id,
      label: adapter.name,
      hint: detectedIds.has(adapter.id) ? "detected" : "not detected",
    })),
    initialValues: detected.map((d) => d.id),
    required: false,
  });

  if (clack.isCancel(chosenIds)) {
    clack.cancel("Setup cancelled.");
    return null;
  }

  const chosenSet = new Set(chosenIds);
  return ALL_AGENT_ADAPTERS.filter((a) => chosenSet.has(a.id));
}

async function configureAdapters(
  adapters: readonly AgentAdapter[],
  context: AgentContext,
  credentials: { url: string; token: string },
): Promise<string[]> {
  const configured: string[] = [];
  for (const adapter of adapters) {
    const result = await adapter.configure(context, {
      url: credentials.url,
      token: credentials.token,
    });
    configured.push(`${adapter.name} (${result.configPath})`);
  }
  return configured;
}

function printHeadlessSummary(summary: ConnectSummary): void {
  console.log(`Saved credentials to ${summary.configPath}`);
  console.log(
    `Configured ${String(summary.configuredAgents.length)} agent(s): ${summary.adapters.map((a) => a.id).join(", ") || "none"}`,
  );
  console.log(`Installed ${String(summary.installedSkillPaths.length)} skill/command file(s).`);
}

function printInteractiveSummary({ configuredAgents, installedSkillPaths }: ConnectSummary): void {
  if (configuredAgents.length > 0) {
    clack.log.success(`Configured MCP for:\n  - ${configuredAgents.join("\n  - ")}`);
  } else {
    clack.log.warn("No local agents selected for MCP configuration.");
  }
  if (installedSkillPaths.length > 0) {
    clack.log.success(`Installed Bitig skills & commands:\n  - ${installedSkillPaths.join("\n  - ")}`);
  }
  clack.outro("Bitig connection complete!");
}

export async function runConnectCommand(
  opts: {
    token?: string | undefined;
    url?: string | undefined;
    yes?: boolean | undefined;
  },
  deps: CliRuntimeDeps = {},
): Promise<number> {
  const context = agentContext(deps);
  const fetchFn = deps.fetchFn ?? fetch;
  const isHeadless = Boolean(opts.yes);

  if (!isHeadless) {
    clack.intro("Bitig Connect — MCP & Agent Skill Provisioner");
  }

  const { credentials, configPath } = await authenticateAndSave({
    tokenFlag: opts.token,
    urlFlag: opts.url,
    yes: isHeadless,
    env: context.env,
    homedir: context.homedir,
    fetchFn,
    openBrowserFn: deps.openBrowserFn,
  });

  const detected = detectInstalledAgents(context);
  const adapters = isHeadless ? detected : await chooseAdapters(detected);
  if (adapters === null) return 1;

  const configuredAgents = await configureAdapters(adapters, context, credentials);
  const skillContent = await resolveSkillMarkdown({
    fetchFn,
    skipRemote: deps.fetchFn === undefined,
  });
  const installedSkillPaths = installAgentSkills(
    adapters.map((a) => a.id),
    context.homedir,
    skillContent,
  );

  const printSummary = isHeadless ? printHeadlessSummary : printInteractiveSummary;
  printSummary({ configPath, adapters, configuredAgents, installedSkillPaths });
  return 0;
}
