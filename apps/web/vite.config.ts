import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Plugin, ViteDevServer } from "vite";
import { defineConfig } from "vitest/config";
import rootPackage from "../../package.json" with { type: "json" };

const DEV_PORT = 5173;
// wrangler dev's default port; the Worker owns /health and /api/*.
const WORKER_DEV_ORIGIN = "http://localhost:8787";
const DOCS_LOADER_MODULE_URL = new URL("../../scripts/docs/load-docs.mjs", import.meta.url).href;

interface DocsTextAsset {
  readonly status: number;
  readonly contentType: string;
  readonly body: string;
}

interface DocsLoaderModule {
  readonly DEFAULT_SITE_DIR: string;
  readonly loadDocs: () => unknown;
  readonly resolveDocsVirtualId: (id: string) => string | null;
  readonly loadDocsVirtualModule: (docs: unknown, resolvedId: string) => string | null;
  readonly resolveDocsTextAsset: (docs: unknown, requestUrl: string) => DocsTextAsset | null;
}

function isWithinSiteDir(filePath: string, siteDir: string): boolean {
  return filePath === siteDir || filePath.startsWith(`${siteDir}/`) || filePath.startsWith(`${siteDir}\\`);
}

function registerDocsWatcher(server: ViteDevServer, siteDir: string, onInvalidate: () => void): void {
  server.watcher.add(siteDir);
  const handleFsEvent = (changedPath: string): void => {
    if (!isWithinSiteDir(changedPath, siteDir)) return;
    onInvalidate();
    server.ws.send({ type: "full-reload" });
  };
  server.watcher.on("change", handleFsEvent);
  server.watcher.on("add", handleFsEvent);
  server.watcher.on("unlink", handleFsEvent);
}

function registerDocsMiddleware(
  server: ViteDevServer,
  resolveAsset: (url: string) => Promise<DocsTextAsset | null>,
): void {
  server.middlewares.use((req, res, next) => {
    const method = req.method ?? "GET";
    const url = req.url;
    if ((method !== "GET" && method !== "HEAD") || url === undefined) {
      next();
      return;
    }
    void resolveAsset(url).then(
      (asset) => {
        if (asset === null) {
          next();
          return;
        }
        res.statusCode = asset.status;
        res.setHeader("Content-Type", asset.contentType);
        res.setHeader("Cache-Control", "no-cache");
        res.end(method === "HEAD" ? undefined : asset.body);
      },
      (error: unknown) => {
        next(error);
      },
    );
  });
}

function bitigDocsPlugin(): Plugin {
  let loaderPromise: Promise<DocsLoaderModule> | null = null;
  let cachedDocs: unknown = null;
  const loadedVirtualIds = new Set<string>();

  const getLoader = (): Promise<DocsLoaderModule> => {
    loaderPromise ??= import(DOCS_LOADER_MODULE_URL) as Promise<DocsLoaderModule>;
    return loaderPromise;
  };

  const getDocs = async (): Promise<{ readonly loader: DocsLoaderModule; readonly docs: unknown }> => {
    const loader = await getLoader();
    cachedDocs ??= loader.loadDocs();
    return { loader, docs: cachedDocs };
  };

  return {
    name: "bitig-docs",
    async buildStart() {
      cachedDocs = null;
      await getDocs();
    },
    async resolveId(id) {
      const loader = await getLoader();
      return loader.resolveDocsVirtualId(id);
    },
    async load(id) {
      if (!id.startsWith("\0virtual:bitig-docs-")) return null;
      const { loader, docs } = await getDocs();
      const source = loader.loadDocsVirtualModule(docs, id);
      if (source !== null) loadedVirtualIds.add(id);
      return source;
    },
    async configureServer(server) {
      const loader = await getLoader();
      const invalidateDocs = (): void => {
        cachedDocs = null;
        for (const virtualId of loadedVirtualIds) {
          const mod = server.moduleGraph.getModuleById(virtualId);
          if (mod !== undefined) server.moduleGraph.invalidateModule(mod);
        }
      };
      registerDocsWatcher(server, loader.DEFAULT_SITE_DIR, invalidateDocs);
      registerDocsMiddleware(server, async (url) => {
        const { docs } = await getDocs();
        return loader.resolveDocsTextAsset(docs, url);
      });
    },
  };
}

export default defineConfig({
  plugins: [bitigDocsPlugin(), react(), tailwindcss()],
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
