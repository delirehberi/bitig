import { describe, expect, it } from "vitest";
import { defaultIdGenerator, DEFAULT_ORGANISATION_ID } from "@bitig/core";
import { TEST_T3_ENCRYPTION_KEY } from "../test/constants";
import { mintMcpRunToken, verifyMcpRunToken } from "./mcp-run-token";

describe("run-scoped MCP signatures", () => {
  it("round trips only with the signing secret", async () => {
    const identity = { runId: defaultIdGenerator(), orgId: DEFAULT_ORGANISATION_ID };
    const token = await mintMcpRunToken(identity, TEST_T3_ENCRYPTION_KEY);
    expect(await verifyMcpRunToken(token, TEST_T3_ENCRYPTION_KEY)).toEqual(identity);
    expect(await verifyMcpRunToken(token, `${TEST_T3_ENCRYPTION_KEY}-other`)).toBeUndefined();
    expect(await verifyMcpRunToken(`${token}x`, TEST_T3_ENCRYPTION_KEY)).toBeUndefined();
  });

  it("rejects forged payloads, malformed credentials and missing configuration", async () => {
    const identity = { runId: defaultIdGenerator(), orgId: DEFAULT_ORGANISATION_ID };
    const token = await mintMcpRunToken(identity, TEST_T3_ENCRYPTION_KEY);
    const signature = token.split(".")[1] ?? "";
    const forged = `bitig_run_${btoa(JSON.stringify({ ...identity, runId: defaultIdGenerator() }))}.${signature}`;
    for (const invalid of [forged, "bitig_run_", `${token}.extra`, "untrusted"]) {
      expect(await verifyMcpRunToken(invalid, TEST_T3_ENCRYPTION_KEY)).toBeUndefined();
    }
    expect(await verifyMcpRunToken(token, "")).toBeUndefined();
    await expect(mintMcpRunToken(identity, "")).rejects.toThrow("must be configured");
  });
});
