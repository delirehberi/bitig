import { Hono } from "hono";
import type { AppEnv } from "../../index";
import { conversationRouter } from "./conversations";
import { hostsRouter } from "./hosts";
import { mappingsRouter } from "./mappings";
import { oauthStartRouter } from "./oauth-start";
import { runsRouter } from "./runs";
import { taskChildrenRouter } from "./task-children";
import { taskRunProfileRouter } from "./task-run-profile";
import { taskRunsRouter } from "./task-runs";
import { threadsRouter } from "./threads";

export { PutProjectRunSettingsBodySchema, PutTaskRunProfileBodySchema } from "./body-schemas";
export { t3OauthCallbackRouter } from "./oauth-callback";
export {
  buildHostFolderDeps,
  buildServiceDeps,
  handleT3RouteError,
  hostFolderErrorResponse,
  requireOrgOwner,
} from "./shared";

export const t3ApiRouter = new Hono<AppEnv>()
  .route("/threads", conversationRouter)
  .route("/projects/:projectId/threads", conversationRouter)
  .route("/", hostsRouter)
  .route("/", oauthStartRouter)
  .route("/", mappingsRouter)
  .route("/", runsRouter)
  .route("/", threadsRouter);

export const t3TaskRunsRouter = new Hono<AppEnv>()
  .route("/", taskRunProfileRouter)
  .route("/", taskRunsRouter)
  .route("/", taskChildrenRouter);
