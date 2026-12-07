import { Command } from "commander";
import { DEFAULT_MCP_URL } from "./auth";
import { runConnectCommand } from "./commands/connect";
import type { CliRuntimeDeps } from "./commands/deps";
import { runDisconnectCommand } from "./commands/disconnect";
import { runStatusCommand } from "./commands/status";

export type { CliRuntimeDeps } from "./commands/deps";

export async function runCli(
  argv: string[] = process.argv,
  deps: CliRuntimeDeps = {},
): Promise<number> {
  const program = new Command();
  let exitCode = 0;

  program
    .name("bitig")
    .description("Bitig MCP & Agent Skill Provisioner (@bitig/cli)")
    .version("0.1.0");

  program
    .command("connect")
    .description("Authenticate with Bitig MCP and configure local coding agents & skills")
    .option("--token <token>", "Bitig MCP API token (or set BITIG_API_KEY)")
    .option("--url <url>", "Bitig MCP server URL", DEFAULT_MCP_URL)
    .option("-y, --yes", "Headless mode: skip interactive prompts and configure all detected agents")
    .action(async (options: { token?: string; url?: string; yes?: boolean }) => {
      exitCode = await runConnectCommand(options, deps);
    });

  program
    .command("status")
    .description("Verify connection to Bitig MCP and list configured local agents & skills")
    .option("--token <token>", "Bitig MCP API token override")
    .option("--url <url>", "Bitig MCP server URL override")
    .option("--json", "Output status in JSON format")
    .action(async (options: { token?: string; url?: string; json?: boolean }) => {
      exitCode = await runStatusCommand(options, deps);
    });

  program
    .command("disconnect")
    .description("Remove Bitig MCP entry and skill files from all local agent configs")
    .option("-y, --yes", "Skip confirmation prompt")
    .action(async (options: { yes?: boolean }) => {
      exitCode = await runDisconnectCommand({ yes: options.yes ?? true }, deps);
    });

  try {
    await program.parseAsync(argv);
    return exitCode;
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

if (
  import.meta.url.startsWith("file:") &&
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1])
) {
  runCli()
    .then((code) => {
      if (code !== 0) {
        process.exit(code);
      }
    })
    .catch((err: unknown) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
