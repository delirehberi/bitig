import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import rootPackage from "../../package.json" with { type: "json" };

const DEV_PORT = 5173;
// wrangler dev's default port; the Worker owns /health and /api/*.
const WORKER_DEV_ORIGIN = "http://localhost:8787";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    // Single version source: the root package.json (see scripts/release/version.mjs).
    __APP_VERSION__: JSON.stringify(rootPackage.version),
  },
  server: {
    port: DEV_PORT,
    strictPort: true,
    proxy: {
      "/health": WORKER_DEV_ORIGIN,
      "/webhooks/": WORKER_DEV_ORIGIN,
      "/api": {
        target: WORKER_DEV_ORIGIN,
        ws: true,
      },
    },
  },
  build: {
    outDir: "dist",
    // dist/ is uploaded verbatim as public Worker assets; don't publish maps.
    sourcemap: false,
  },
  test: {
    css: true,
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    restoreMocks: true,
    unstubGlobals: true,
  },
});
