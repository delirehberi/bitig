import * as os from "node:os";
import type { AgentContext } from "../agents";

export interface CliRuntimeDeps {
  readonly homedir?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly fetchFn?: typeof fetch | undefined;
  readonly openBrowserFn?: ((url: string) => Promise<unknown>) | undefined;
  readonly execCommand?: ((cmd: string, args: string[]) => Promise<{ stdout: string; stderr: string }>) | undefined;
  readonly preferCliForClaude?: boolean | undefined;
}

export function agentContext(deps: CliRuntimeDeps): AgentContext {
  return {
    homedir: deps.homedir ?? os.homedir(),
    env: deps.env ?? process.env,
    execCommand: deps.execCommand,
    preferCliForClaude: deps.preferCliForClaude,
  };
}
