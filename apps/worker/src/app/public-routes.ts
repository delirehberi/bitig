import type { Hono } from "hono";
import { BUILD_INFO } from "../build-info.generated";
import type { AppEnv, HealthResponse, VersionResponse } from "../index";
import { PUBLIC_CHANGELOG } from "../public-changelog.generated";
import { EMBED_SCRIPT_PATH, serveEmbedScript } from "../routes/embed";
import { publicFeedbackRouter } from "../routes/feedback";

const CHANGELOG_CACHE_CONTROL = "public, max-age=60";

/** Unauthenticated routes: health, build identity, changelog, embed script and public feedback. */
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

  // User-facing deploy changelog (Features + Deprecated); text/plain, no authentication.
  app.get("/changelog", (c) => c.text(PUBLIC_CHANGELOG, 200, { "Cache-Control": CHANGELOG_CACHE_CONTROL }));

  app.get(EMBED_SCRIPT_PATH, serveEmbedScript);

  // Public feedback form page and submission endpoint (outside /api/*)
  app.route("/f", publicFeedbackRouter);
}
