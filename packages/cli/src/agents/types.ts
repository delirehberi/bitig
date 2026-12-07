export type AgentId = "claude" | "codex" | "opencode" | "cursor" | "windsurf" | "gemini";

export interface AgentContext {
  readonly homedir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly execCommand?: ((cmd: string, args: string[]) => Promise<{ stdout: string; stderr: string }>) | undefined;
  readonly preferCliForClaude?: boolean | undefined;
}

export interface AgentConnectionConfig {
  readonly url: string;
  readonly token: string;
}

export interface AgentConfigureResult {
  readonly agentId: AgentId;
  readonly configPath: string;
  readonly backupPath: string | null;
  readonly usedCliCommand: boolean;
}

export interface AgentDisconnectResult {
  readonly agentId: AgentId;
  readonly configPath: string;
  readonly backupPath: string | null;
  readonly removed: boolean;
}

export interface AgentAdapter {
  readonly id: AgentId;
  readonly name: string;
  readonly binaries: readonly string[];
  getConfigPath(ctx: AgentContext): string;
  getDetectDirs(ctx: AgentContext): readonly string[];
  isDetected(ctx: AgentContext): boolean;
  isConfigured(ctx: AgentContext): boolean;
  configure(ctx: AgentContext, config: AgentConnectionConfig): Promise<AgentConfigureResult>;
  disconnect(ctx: AgentContext): Promise<AgentDisconnectResult>;
}
