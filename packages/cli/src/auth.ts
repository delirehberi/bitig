import * as clack from "@clack/prompts";
import * as os from "node:os";
import open from "open";
import { DEFAULT_MCP_URL, loadSavedCredentials, saveCredentials, type BitigCredentials } from "./auth/credentials";
import { promptForToken } from "./auth/prompt-token";
import { validateMcpToken, type TokenValidationResult } from "./auth/token-validation";

export {
  DEFAULT_MCP_URL,
  getCredentialsConfigPath,
  loadSavedCredentials,
  removeSavedCredentials,
} from "./auth/credentials";
export { validateMcpToken } from "./auth/token-validation";

/** The flag wins over the environment, which wins over the saved URL. */
export function resolveMcpUrl(
  flag: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  savedUrl: string | undefined,
): string {
  return flag?.trim() ?? env.BITIG_MCP_URL?.trim() ?? savedUrl ?? DEFAULT_MCP_URL;
}

export interface ResolveCredentialsOptions {
  readonly tokenFlag?: string | undefined;
  readonly urlFlag?: string | undefined;
  readonly yes?: boolean | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly homedir?: string | undefined;
  readonly fetchFn?: typeof fetch | undefined;
  readonly openBrowserFn?: ((url: string) => Promise<unknown>) | undefined;
}

function headlessToken(savedToken: string | undefined): string {
  if (savedToken) return savedToken;
  throw new Error("No API token provided in headless mode. Pass --token <btg_token> or set BITIG_API_KEY.");
}

function connectedMessage({ serverName, serverVersion }: TokenValidationResult): string {
  if (!serverName) return "Authenticated with Bitig MCP server";
  return `Connected to ${serverName}${serverVersion ? ` v${serverVersion}` : ""}`;
}

async function validateWithSpinner(
  { url, token }: Pick<BitigCredentials, "url" | "token">,
  { fetchFn, quiet }: { fetchFn: typeof fetch; quiet: boolean },
): Promise<void> {
  const spinner = quiet ? null : clack.spinner();
  spinner?.start(`Validating token against ${url}...`);

  const validation = await validateMcpToken(url, token, fetchFn);
  if (!validation.ok) {
    spinner?.stop("Token validation failed.");
    throw new Error(validation.error ?? "Failed to validate Bitig MCP token.");
  }
  spinner?.stop(connectedMessage(validation));
}

async function resolveToken(
  options: ResolveCredentialsOptions,
  saved: { mcpUrl: string; token: string | undefined },
): Promise<string> {
  const env = options.env ?? process.env;
  const token = options.tokenFlag?.trim() ?? env.BITIG_API_KEY?.trim();
  if (token) return token;
  if (options.yes) return headlessToken(saved.token);
  const openBrowserFn = options.openBrowserFn ?? ((url: string) => open(url));
  return promptForToken({ mcpUrl: saved.mcpUrl, savedToken: saved.token, openBrowserFn });
}

export async function authenticateAndSave(
  options: ResolveCredentialsOptions = {},
): Promise<{ credentials: BitigCredentials; configPath: string }> {
  const env = options.env ?? process.env;
  const homedir = options.homedir ?? os.homedir();
  const saved = loadSavedCredentials(homedir, env);
  const mcpUrl = resolveMcpUrl(options.urlFlag, env, saved?.url);
  const token = await resolveToken(options, { mcpUrl, token: saved?.token });

  await validateWithSpinner(
    { url: mcpUrl, token },
    { fetchFn: options.fetchFn ?? fetch, quiet: Boolean(options.yes) },
  );

  const credentials: BitigCredentials = { token, url: mcpUrl, updatedAt: new Date().toISOString() };
  const configPath = saveCredentials(credentials, homedir, env);
  return { credentials, configPath };
}
