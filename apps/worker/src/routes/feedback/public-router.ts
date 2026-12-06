import { Hono } from "hono";
import { FeedbackPageUrlSchema } from "@bitig/core";
import type { Context } from "hono";
import type { AppEnv } from "../../index";
import { HTTP_OK } from "./constants";
import { signFeedbackTimestamp } from "./crypto";
import { renderPublicFeedbackPage } from "./html-form-page";
import { renderFeedbackPrivacyPage } from "./html-pages";
import { isEmbedParam } from "./payload";
import { respondPublicNotFound } from "./public-responses";
import { loadPublicForm } from "./public-submission-checks";
import { handlePublicSubmission } from "./public-submission";

async function handlePublicPrivacyPage(
  c: Context<AppEnv>,
  rawPublicId: string,
): Promise<Response> {
  const loaded = await loadPublicForm(c, rawPublicId);
  if (!loaded) {
    return respondPublicNotFound(c);
  }
  return c.html(renderFeedbackPrivacyPage(loaded.form), HTTP_OK);
}

function parseQueryPageUrl(c: Context<AppEnv>): { pageUrl?: string } {
  const rawPageUrl = c.req.query("pageUrl") ?? c.req.query("url");
  if (rawPageUrl === undefined) {
    return {};
  }
  const parsedPageUrl = FeedbackPageUrlSchema.safeParse(rawPageUrl.trim());
  return parsedPageUrl.success ? { pageUrl: parsedPageUrl.data } : {};
}

async function handlePublicFormPage(c: Context<AppEnv>, rawPublicId: string): Promise<Response> {
  const loaded = await loadPublicForm(c, rawPublicId);
  if (!loaded) {
    return respondPublicNotFound(c);
  }
  const { form } = loaded;
  const config = c.get("config");
  const timestampMs = Date.now();
  const timestampSig = await signFeedbackTimestamp(form.publicId, timestampMs, config);
  const embed = isEmbedParam(c.req.query("embed"));

  return c.html(
    renderPublicFeedbackPage(form, {
      embed,
      timestampMs,
      timestampSig,
      turnstileSiteKey: config.TURNSTILE_SITE_KEY,
      ...parseQueryPageUrl(c),
    }),
    HTTP_OK,
  );
}

export const publicFeedbackRouter = new Hono<AppEnv>()
  .get("/privacy", (c) => {
    return c.html(renderFeedbackPrivacyPage(), HTTP_OK);
  })
  .get("/:publicId/privacy", (c) => handlePublicPrivacyPage(c, c.req.param("publicId")))
  .get("/:publicId", (c) => handlePublicFormPage(c, c.req.param("publicId")))
  .post("/:publicId", (c) => handlePublicSubmission(c, c.req.param("publicId")));
