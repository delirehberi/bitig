import type { Hono } from "hono";
import { BUILD_INFO } from "../build-info.generated";
import type { AppEnv, HealthResponse, VersionResponse } from "../index";
import { EMBED_SCRIPT_PATH, serveEmbedScript } from "../routes/embed";
import { publicFeedbackRouter } from "../routes/feedback";

/** Unauthenticated routes: health, build identity, the embed script and public feedback forms. */
export function registerPublicRoutes(app: Hono<AppEnv>): void {
  app.get("/health", (c) =>
    c.json<HealthResponse>({
      status: "ok",
      version: BUILD_INFO.semver,
      storageMode: c.get("config").STORAGE_MODE,
      hierarchyMode: c.get("config").HIERARCHY_MODE,
    }),
  );

  // Public build identity (commit and per-deployment ID); no authentication, no secrets.
  app.get("/api/version", (c) =>
    c.json<VersionResponse>({
      version: BUILD_INFO.version,
      commit: BUILD_INFO.commit,
      dirty: BUILD_INFO.dirty,
      buildId: BUILD_INFO.buildId,
      builtAt: BUILD_INFO.builtAt,
    }),
  );

  app.get(EMBED_SCRIPT_PATH, serveEmbedScript);

  // Public feedback form page and submission endpoint (outside /api/*)
  app.route("/f", publicFeedbackRouter);
}
