import { ValidationError } from "@bitig/core";
import type { T3D1Store } from "@bitig/storage-d1";
import type { Context } from "hono";
import type { z } from "zod";
import type { AppEnv } from "../../index";
import { decryptT3Token, encryptT3Token } from "../../t3/crypto";
import type { putAiRouterBodySchema } from "./ai-router-schemas";

const HTTP_BAD_REQUEST = 400;

type AiRouterRecord = Awaited<ReturnType<T3D1Store["getAiRouterSettingsRecord"]>>;

const CLEARED_TOKEN = {
  encryptedApiToken: null,
  tokenIv: null,
  tokenLast4: null,
  clearToken: true,
} as const;

function missingEncryptionKey(c: Context<AppEnv>): Response {
  return c.json(
    { error: "configuration_error", message: "T3_ENCRYPTION_KEY is not configured" },
    HTTP_BAD_REQUEST,
  );
}

/** The token columns to write: cleared, newly encrypted, or empty to keep the stored token. */
export async function tokenChange(
  c: Context<AppEnv>,
  { apiToken, clearToken }: Pick<z.output<typeof putAiRouterBodySchema>, "apiToken" | "clearToken">,
) {
  if (clearToken === true || apiToken === null) return CLEARED_TOKEN;
  if (apiToken === undefined) return {};
  const trimmedToken = apiToken.trim();
  if (!trimmedToken) return CLEARED_TOKEN;
  const encryptionKey = c.get("config").T3_ENCRYPTION_KEY;
  if (!encryptionKey) return missingEncryptionKey(c);
  const encrypted = await encryptT3Token(trimmedToken, encryptionKey);
  return {
    encryptedApiToken: encrypted.ciphertext,
    tokenIv: encrypted.iv,
    tokenLast4: trimmedToken.slice(-4),
  };
}

/** The token to test with: the one in the request, else the stored one. */
export async function tokenForTest(
  c: Context<AppEnv>,
  requested: string | undefined,
  existing: AiRouterRecord,
): Promise<string | Response> {
  const apiToken = requested?.trim();
  if (apiToken) return apiToken;
  if (!existing?.encryptedApiToken || !existing.tokenIv) {
    throw new ValidationError("aiRouter", [
      {
        code: "custom",
        path: ["apiToken"],
        message: "AI router API token is not set.",
      },
    ]);
  }
  const encryptionKey = c.get("config").T3_ENCRYPTION_KEY;
  if (!encryptionKey) return missingEncryptionKey(c);
  return decryptT3Token({ ciphertext: existing.encryptedApiToken, iv: existing.tokenIv }, encryptionKey);
}
