import * as clack from "@clack/prompts";
import { ALL_AGENT_ADAPTERS, type AgentContext } from "../agents";
import { removeSavedCredentials } from "../auth";
import { removeAgentSkills } from "../skills";
import { agentContext, type CliRuntimeDeps } from "./deps";

async function confirmDisconnect(): Promise<boolean> {
  const confirmed = await clack.confirm({
    message: "Remove Bitig MCP configuration, skills, and saved credentials from all local agents?",
    initialValue: true,
  });
  if (clack.isCancel(confirmed) || !confirmed) {
    clack.cancel("Disconnect cancelled.");
    return false;
  }
  return true;
}

async function disconnectAgents(context: AgentContext): Promise<string[]> {
  const removed: string[] = [];
  for (const adapter of ALL_AGENT_ADAPTERS) {
    const res = await adapter.disconnect(context);
    if (res.removed) {
      removed.push(`${adapter.name} (${res.configPath})`);
    }
  }
  return removed;
}

export async function runDisconnectCommand(
  opts: {
    yes?: boolean | undefined;
  },
  deps: CliRuntimeDeps = {},
): Promise<number> {
  const context = agentContext(deps);
  if (!opts.yes && !(await confirmDisconnect())) return 1;

  const removedConfigs = await disconnectAgents(context);
  const removedSkills = removeAgentSkills(
    ALL_AGENT_ADAPTERS.map((a) => a.id),
    context.homedir,
  );
  const removedCreds = removeSavedCredentials(context.homedir, context.env);

  console.log(
    `Removed Bitig MCP entry from ${String(removedConfigs.length)} agent config(s)${
      removedConfigs.length > 0 ? `: ${removedConfigs.join(", ")}` : "."
    }`,
  );
  console.log(`Removed ${String(removedSkills.length)} skill/command file(s).`);
  if (removedCreds) {
    console.log("Removed saved credentials (~/.config/bitig/config.json).");
  }

  return 0;
}
