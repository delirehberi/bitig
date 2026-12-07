import { ValidationError, decodeBase64 } from "@bitig/core";
import type { Context } from "hono";
import type { AppEnv } from "../../index";
import { HTTP_BAD_REQUEST, HTTP_CREATED, headerActor } from "../request";

interface Upload {
  readonly name: string;
  readonly mimeType: string | undefined;
  readonly data: Uint8Array | string;
}

function invalidField(c: Context<AppEnv>, path: string[], message: string) {
  return c.json({ error: "validation_error", details: [{ path, message }] }, HTTP_BAD_REQUEST);
}

async function saveUpload(c: Context<AppEnv>, taskId: string, { name, mimeType, data }: Upload) {
  const actor = headerActor(c);
  const attachment = await c
    .get("storage")
    .addAttachment(
      { taskId, name, ...(mimeType !== undefined ? { mimeType } : {}), data },
      actor ? { actor } : undefined,
    );
  return c.json(attachment, HTTP_CREATED);
}

async function uploadMultipart(c: Context<AppEnv>, taskId: string) {
  const formData = await c.req.formData().catch((err: unknown) => {
    throw new ValidationError("addAttachment", [
      { code: "custom", path: ["file"], message: "Invalid multipart form data", input: String(err) },
    ]);
  });
  const fileEntry = formData.get("file");
  if (!(fileEntry instanceof File)) return invalidField(c, ["file"], "Expected a file field");
  const nameOverride = formData.get("name");
  const name = typeof nameOverride === "string" && nameOverride.trim().length > 0 ? nameOverride : fileEntry.name;
  const data = new Uint8Array(await fileEntry.arrayBuffer());
  return saveUpload(c, taskId, { name, mimeType: fileEntry.type ? fileEntry.type : undefined, data });
}

async function uploadJson(c: Context<AppEnv>, taskId: string) {
  const body = (await c.req.json().catch(() => null)) as {
    name?: unknown;
    mimeType?: unknown;
    data?: unknown;
    content?: unknown;
  } | null;
  if (!body || typeof body !== "object") return invalidField(c, [], "Expected JSON object");
  const name = typeof body.name === "string" ? body.name : "";
  const mimeType = typeof body.mimeType === "string" ? body.mimeType : undefined;
  if (typeof body.content === "string") {
    return saveUpload(c, taskId, { name, mimeType, data: body.content });
  }
  if (typeof body.data !== "string") return invalidField(c, ["data"], "Expected base64 data or text content");
  return saveUpload(c, taskId, { name, mimeType, data: decodeBase64(body.data, "addAttachment") });
}

/** Accepts a multipart `file` field or a JSON body with base64 `data` or text `content`. */
export function uploadAttachment(c: Context<AppEnv>, taskId: string) {
  const contentType = c.req.header("content-type")?.toLowerCase() ?? "";
  return contentType.includes("multipart/form-data") ? uploadMultipart(c, taskId) : uploadJson(c, taskId);
}
