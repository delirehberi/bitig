import * as esbuild from "esbuild";
import { chmodSync } from "node:fs";
import { readRootVersion } from "../../scripts/release/version.mjs";

await esbuild.build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  platform: "node",
  target: "node26",
  format: "esm",
  outfile: "dist/bitig.js",
  // Single version source: the root package.json (see scripts/release/version.mjs).
  define: { __APP_VERSION__: JSON.stringify(readRootVersion()) },
  banner: {
    js: `#!/usr/bin/env node
import { createRequire as __createRequire } from "node:module";
const require = __createRequire(import.meta.url);
`,
  },
  sourcemap: true,
});

chmodSync("dist/bitig.js", 0o755);

