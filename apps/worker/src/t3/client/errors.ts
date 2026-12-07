import { z } from "zod";

export class T3OAuthError extends Error {
  override readonly name = "T3OAuthError";
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export class T3McpError extends Error {
  override readonly name = "T3McpError";
  readonly code: string;
  /**
   * The `code` T3 put in a failed tool result, when it sent one (e.g. `capability_denied`).
   * T3 reports tool failures as JSON text such as `{"_tag":"OrchestratorMcpFailure","code":…}`.
   */
  readonly t3Code: string | undefined;
  /** The human-readable `message` from such a failure, without the JSON wrapper. */
  readonly t3Message: string | undefined;

  constructor(
    code: string,
    message: string,
    details?: { t3Code?: string | undefined; t3Message?: string | undefined },
  ) {
    super(message);
    this.code = code;
    this.t3Code = details?.t3Code;
    this.t3Message = details?.t3Message;
  }
}

const T3ToolFailureSchema = z.looseObject({
  code: z.string().trim().min(1).max(200),
  message: z.string().trim().min(1).max(4000).optional(),
});

export function parseT3ToolFailure(text: string | undefined): { t3Code?: string; t3Message?: string } {
  if (!text) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    // Plain-text failures carry no structured code; the text itself becomes the message.
    return {};
  }
  const parsed = T3ToolFailureSchema.safeParse(raw);
  if (!parsed.success) return {};
  return {
    t3Code: parsed.data.code,
    ...(parsed.data.message ? { t3Message: parsed.data.message } : {}),
  };
}
