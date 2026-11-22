import rootPackage from "../../package.json" with { type: "json" };
import { defineConfig } from "vitest/config";

export default defineConfig({
  define: {
    // Same single version source as the bundle (see scripts/release/version.mjs).
    __APP_VERSION__: JSON.stringify(rootPackage.version),
  },
});
