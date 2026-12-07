/**
 * Precedence resolution for Bitig configuration and data directories.
 */
import { createHash } from "node:crypto";
import * as path from "node:path";
import { expandHome, parseConfigFile, type BitigConfig } from "../config";
import { resolveXdgPaths } from "./xdg";

type PathSource = "flag" | "env" | "config" | "default";

export interface ResolvePathsInput {
  readonly flags?:
    | {
        readonly dataDir?: string | undefined;
        readonly config?: string | undefined;
      }
    | undefined;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly homedir: string;
  readonly readFileSync: (filePath: string) => string | null;
}

export interface ResolvedBitigPaths {
  readonly dataDir: string;
  readonly dataDirSource: PathSource;
  readonly configFile: string;
  readonly configSource: PathSource;
  readonly lockFile: string;
  readonly config: BitigConfig;
}

function isNonEmpty(value: string | undefined): value is string {
  return value !== undefined && value.trim() !== "";
}

function resolveConfigLocation(
  opts: ResolvePathsInput,
  configHome: string,
): { configFile: string; configSource: PathSource } {
  if (isNonEmpty(opts.flags?.config)) {
    return { configFile: path.resolve(expandHome(opts.flags.config, opts.homedir)), configSource: "flag" };
  }
  if (isNonEmpty(opts.env.BITIG_CONFIG)) {
    return { configFile: path.resolve(expandHome(opts.env.BITIG_CONFIG, opts.homedir)), configSource: "env" };
  }
  return { configFile: path.join(configHome, "bitig", "config.yaml"), configSource: "default" };
}

function loadConfig(opts: ResolvePathsInput, configFile: string, configSource: PathSource): BitigConfig {
  const configContent = opts.readFileSync(configFile);
  if (configContent !== null) {
    return parseConfigFile(configContent, configFile);
  }
  if (configSource !== "default") {
    throw new Error(`Explicit config file not found: ${configFile}`);
  }
  return {};
}

function resolveDataDir(
  opts: ResolvePathsInput,
  config: BitigConfig,
  dataHome: string,
): { dataDir: string; dataDirSource: PathSource } {
  if (isNonEmpty(opts.flags?.dataDir)) {
    return { dataDir: path.resolve(expandHome(opts.flags.dataDir, opts.homedir)), dataDirSource: "flag" };
  }
  if (isNonEmpty(opts.env.BITIG_DATA_DIR)) {
    return { dataDir: path.resolve(expandHome(opts.env.BITIG_DATA_DIR, opts.homedir)), dataDirSource: "env" };
  }
  if (isNonEmpty(config.data_dir)) {
    return { dataDir: path.resolve(expandHome(config.data_dir, opts.homedir)), dataDirSource: "config" };
  }
  return { dataDir: path.join(dataHome, "bitig"), dataDirSource: "default" };
}

function resolveLockFile(dataDir: string, runtimeDir: string | undefined): string {
  const hash = createHash("sha256").update(dataDir).digest("hex").slice(0, 16);
  if (runtimeDir !== undefined) {
    return path.join(runtimeDir, "bitig", `${hash}.lock`);
  }
  return path.join(dataDir, ".bitig.lock");
}

export function resolveBitigPaths(opts: ResolvePathsInput): ResolvedBitigPaths {
  const xdg = resolveXdgPaths({ env: opts.env, homedir: opts.homedir });
  const { configFile, configSource } = resolveConfigLocation(opts, xdg.configHome);
  const config = loadConfig(opts, configFile, configSource);
  const { dataDir, dataDirSource } = resolveDataDir(opts, config, xdg.dataHome);
  const lockFile = resolveLockFile(dataDir, xdg.runtimeDir);

  return {
    dataDir,
    dataDirSource,
    configFile,
    configSource,
    lockFile,
    config,
  };
}
