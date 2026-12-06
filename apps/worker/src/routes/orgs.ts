import { Hono } from "hono";
import type { AppEnv } from "../index";
import { modelLevelsRouter } from "./model-levels";
import { orgRolesRouter } from "./org-roles";
import { aiRouterSettingsRouter } from "./orgs/ai-router";
import { invitationsRouter } from "./orgs/invitations";
import { membersRouter } from "./orgs/members";
import { organisationsRouter } from "./orgs/organisations";
import { runLevelsRouter } from "./orgs/run-levels";

export { invitationsAcceptRouter, invitationsPublicRouter } from "./orgs/invitation-links";

export const orgsRouter = new Hono<AppEnv>();

orgsRouter.route("/", modelLevelsRouter);
orgsRouter.route("/", orgRolesRouter);
orgsRouter.route("/", organisationsRouter);
orgsRouter.route("/", membersRouter);
orgsRouter.route("/", invitationsRouter);
orgsRouter.route("/", runLevelsRouter);
orgsRouter.route("/", aiRouterSettingsRouter);
