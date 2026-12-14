import type { Hono } from "hono";
import { apiAuth } from "../auth";
import { csrfProtection } from "../csrf";
import type { AppEnv } from "../index";
import { API_POLICY, authFailureGuard, rateLimit } from "../rate-limit";
import { realtimeRouter } from "../realtime";
import { feedbackFormsRouter, projectFeedbackFormsRouter, taskFeedbackRouter } from "../routes/feedback";
import { taskRunMilestonesRouter } from "../routes/run-milestones";
import { projectApprovalGatesRouter, taskApprovalGatesRouter } from "../routes/approval-gates";
import { taskRunControlsRouter } from "../routes/run-controls";
import { projectsRouter } from "../routes/projects";
import { projectMemoryRouter } from "../routes/project-memory";
import { projectMemoryCrudRouter } from "../routes/project-memory-crud";
import { tasksRouter } from "../routes/tasks";
import { taskHandoffsRouter } from "../routes/task-handoffs";
import { commentsRouter } from "../routes/comments";
import { attachmentsRouter } from "../routes/attachments";
import { backupRouter } from "../routes/backup";
import { mcpTokensRouter } from "../routes/mcp-tokens";
import { notificationsRouter } from "../routes/notifications";
import { sessionRouter } from "../routes/session";
import { meRouter } from "../routes/me";
import { invitationsAcceptRouter, invitationsPublicRouter, orgsRouter } from "../routes/orgs";
import { adminRouter } from "../routes/admin";
import { t3ApiRouter, t3OauthCallbackRouter, t3TaskRunsRouter } from "../routes/t3";
import { webhooksApiRouter } from "../routes/webhooks";
import { workQueueItemsRouter, workQueueRouter, workQueuesRouter } from "../routes/work-queue";
import { workStallsRouter } from "../routes/work-stalls";

/** Guards and routes under `/api/*`. Routes registered before `apiAuth` are reachable signed out. */
export function registerApiRoutes(app: Hono<AppEnv>): void {
  // Rate limiting and CSRF protection on /api/* routes
  app.use("/api/*", rateLimit(API_POLICY));
  app.use("/api/*", csrfProtection());

  // Clients over the failed-login budget get 429 before any credentials are checked
  app.use("/api/*", authFailureGuard());

  // Sign-in, public invitation preview, and OAuth PKCE callback routes answer before the guard below
  app.route("/api/auth", sessionRouter);
  app.route("/api/invitations", invitationsPublicRouter);
  app.route("/api/t3/oauth/callback", t3OauthCallbackRouter);

  // A session cookie or Bearer personal access token guards every other /api/* route
  app.use("/api/*", apiAuth());
  registerResourceRoutes(app);
}

function registerResourceRoutes(app: Hono<AppEnv>): void {
  // Multi-user account, organisation, invitation and admin routes
  app.route("/api/me", meRouter);
  app.route("/api/orgs", orgsRouter);
  app.route("/api/invitations", invitationsAcceptRouter);
  app.route("/api/admin", adminRouter);

  // REST API routes
  app.route("/api/projects", projectsRouter);
  app.route("/api/projects", projectFeedbackFormsRouter);
  app.route("/api/projects", projectApprovalGatesRouter);
  app.route("/api/projects", projectMemoryRouter);
  app.route("/api/projects", projectMemoryCrudRouter);
  app.route("/api/feedback-forms", feedbackFormsRouter);
  app.route("/api/tasks", tasksRouter);
  app.route("/api/tasks", taskHandoffsRouter);
  app.route("/api/tasks", taskFeedbackRouter);
  app.route("/api/tasks", t3TaskRunsRouter);
  app.route("/api/tasks", taskRunMilestonesRouter);
  app.route("/api/tasks", taskRunControlsRouter);
  app.route("/api/tasks", taskApprovalGatesRouter);
  app.route("/api/comments", commentsRouter);
  app.route("/api/attachments", attachmentsRouter);
  app.route("/api/webhooks", webhooksApiRouter);
  app.route("/api/backup", backupRouter);
  app.route("/api/notifications", notificationsRouter);
  app.route("/api/realtime", realtimeRouter);
  app.route("/api/t3", t3ApiRouter);
  app.route("/api/mcp-tokens", mcpTokensRouter);
  app.route("/api/work-queue", workQueueRouter);
  app.route("/api/work-queues", workQueuesRouter);
  app.route("/api/work-queue-items", workQueueItemsRouter);
  app.route("/api/work-stalls", workStallsRouter);
}
