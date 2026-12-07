import * as clack from "@clack/prompts";

function deriveTokensSettingsUrl(mcpUrl: string): string {
  try {
    const parsed = new URL(mcpUrl);
    return `${parsed.origin}/settings/tokens`;
  } catch {
    return "https://bitig.emre.xyz/settings/tokens";
  }
}

function cancelAuthentication(): never {
  clack.cancel("Authentication cancelled.");
  throw new Error("Authentication cancelled by user.");
}

async function chooseAuthMethod(settingsUrl: string, hasSavedToken: boolean): Promise<string> {
  const method = await clack.select({
    message: "How would you like to authenticate with Bitig?",
    options: [
      { value: "browser", label: `Open ${settingsUrl} in browser and paste API token` },
      { value: "paste", label: "Paste an existing Bitig API token directly" },
      ...(hasSavedToken
        ? [{ value: "saved", label: "Use saved token from ~/.config/bitig/config.json" }]
        : []),
    ],
  });
  return clack.isCancel(method) ? cancelAuthentication() : method;
}

async function openSettingsPage(
  settingsUrl: string,
  openBrowserFn: (url: string) => Promise<unknown>,
): Promise<void> {
  try {
    await openBrowserFn(settingsUrl);
    clack.log.info(`Opened ${settingsUrl} in your browser.`);
  } catch {
    clack.log.warn(`Could not open browser automatically. Visit: ${settingsUrl}`);
  }
}

async function pasteToken(): Promise<string> {
  const entered = await clack.password({
    message: "Paste your Bitig MCP API token:",
    mask: "*",
    validate: (val) => (!val || val.trim().length === 0 ? "API token is required." : undefined),
  });
  return clack.isCancel(entered) ? cancelAuthentication() : entered.trim();
}

/** Asks how to authenticate and returns the chosen or pasted token. */
export async function promptForToken(options: {
  mcpUrl: string;
  savedToken: string | undefined;
  openBrowserFn: (url: string) => Promise<unknown>;
}): Promise<string> {
  const settingsUrl = deriveTokensSettingsUrl(options.mcpUrl);
  const method = await chooseAuthMethod(settingsUrl, Boolean(options.savedToken));
  if (method === "saved" && options.savedToken) return options.savedToken;
  if (method === "browser") await openSettingsPage(settingsUrl, options.openBrowserFn);
  return pasteToken();
}
