import * as os from "node:os";
import { ALL_AGENT_ADAPTERS, type AgentContext } from "../agents";
import {
  getCredentialsConfigPath,
  loadSavedCredentials,
  resolveMcpUrl,
  validateMcpToken,
} from "../auth";
import { hasAgentSkillsInstalled } from "../skills";
import type { CliRuntimeDeps } from "./deps";

interface StatusOptions {
  url?: string | undefined;
  token?: string | undefined;
  json?: boolean | undefined;
}

interface EndpointStatus {
  readonly connected: boolean;
  readonly serverName?: string | undefined;
  readonly serverVersion?: string | undefined;
  readonly error?: string | undefined;
}

interface StatusReport {
  readonly url: string;
  readonly credentialsFile: string;
  readonly hasCredentials: boolean;
  readonly endpoint: EndpointStatus;
  readonly agents: ReturnType<typeof agentStatuses>;
}

async function checkEndpoint(
  url: string,
  token: string | undefined,
  fetchFn: typeof fetch,
): Promise<EndpointStatus> {
  if (!token) return { connected: false, error: "No saved credentials or token found." };
  const check = await validateMcpToken(url, token, fetchFn);
  return {
    connected: check.ok,
    serverName: check.serverName,
    serverVersion: check.serverVersion,
    error: check.error,
  };
}

function agentStatuses(context: AgentContext) {
  return ALL_AGENT_ADAPTERS.map((adapter) => ({
    id: adapter.id,
    name: adapter.name,
    detected: adapter.isDetected(context),
    mcpConfigured: adapter.isConfigured(context),
    skillsInstalled: hasAgentSkillsInstalled(adapter.id, context.homedir),
    configPath: adapter.getConfigPath(context),
  }));
}

function printJson({ url, credentialsFile, hasCredentials, endpoint, agents }: StatusReport): void {
  const { connected, serverName, serverVersion, error } = endpoint;
  console.log(
    JSON.stringify(
      { url, credentialsFile, hasCredentials, connected, serverName, serverVersion, error, agents },
      null,
      2,
    ),
  );
}

function connectionLabel({ connected, serverName, serverVersion, error }: EndpointStatus): string {
  if (!connected) return `Disconnected (${error ?? "unknown error"})`;
  if (!serverName) return "Connected";
  return `Connected (${serverName}${serverVersion ? ` v${serverVersion}` : ""})`;
}

function printText({ url, credentialsFile, hasCredentials, endpoint, agents }: StatusReport): void {
  console.log(`Bitig MCP Endpoint: ${url}`);
  console.log(`Credentials File:   ${credentialsFile} (${hasCredentials ? "present" : "missing"})`);
  console.log(`Connection Status:  ${connectionLabel(endpoint)}`);
  console.log("\nLocal Coding Agents:");
  for (const agent of agents) {
    const mcpLabel = agent.mcpConfigured ? "MCP: configured" : "MCP: not configured";
    const skillLabel = agent.skillsInstalled ? "Skills: installed" : "Skills: not installed";
    const detectLabel = agent.detected ? "detected" : "not detected";
    console.log(`  - ${agent.name} [${detectLabel}] -> ${mcpLabel}, ${skillLabel}`);
  }
}

/** Flags win over the environment, which wins over saved credentials. */
function resolveTarget(
  opts: StatusOptions,
  env: Readonly<Record<string, string | undefined>>,
  homedir: string,
): { url: string; token: string | undefined } {
  const saved = loadSavedCredentials(homedir, env);
  return {
    url: resolveMcpUrl(opts.url, env, saved?.url),
    token: opts.token?.trim() ?? env.BITIG_API_KEY?.trim() ?? saved?.token,
  };
}

export async function runStatusCommand(
  opts: StatusOptions,
  deps: CliRuntimeDeps = {},
): Promise<number> {
  const homedir = deps.homedir ?? os.homedir();
  const env = deps.env ?? process.env;
  const { url, token } = resolveTarget(opts, env, homedir);
  const endpoint = await checkEndpoint(url, token, deps.fetchFn ?? fetch);

  const report: StatusReport = {
    url,
    credentialsFile: getCredentialsConfigPath(homedir, env),
    hasCredentials: Boolean(token),
    endpoint,
    agents: agentStatuses({ homedir, env }),
  };
  (opts.json ? printJson : printText)(report);
  return endpoint.connected ? 0 : 1;
}
