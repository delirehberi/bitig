import { describe, expect, it } from "vitest";
import { normalizeT3McpUrl } from "./t3";

describe("normalizeT3McpUrl", () => {
  it("normalizes https origin or /mcp path", () => {
    expect(normalizeT3McpUrl("https://connect.t3.codes")).toEqual({
      origin: "https://connect.t3.codes",
      mcpUrl: "https://connect.t3.codes/mcp",
    });
    expect(normalizeT3McpUrl("https://connect.t3.codes/mcp/")).toEqual({
      origin: "https://connect.t3.codes",
      mcpUrl: "https://connect.t3.codes/mcp",
    });
  });

  it("allows http on localhost and 127.0.0.1 for local testing", () => {
    expect(normalizeT3McpUrl("http://localhost:3456/mcp")).toEqual({
      origin: "http://localhost:3456",
      mcpUrl: "http://localhost:3456/mcp",
    });
    expect(normalizeT3McpUrl("http://127.0.0.1:4000")).toEqual({
      origin: "http://127.0.0.1:4000",
      mcpUrl: "http://127.0.0.1:4000/mcp",
    });
  });

  it("rejects non-loopback http, credentials, query strings, and wrong paths", () => {
    expect(() => normalizeT3McpUrl("http://example.com/mcp")).toThrow(/https:\/\//);
    expect(() => normalizeT3McpUrl("https://user:pass@example.com/mcp")).toThrow(/credentials/);
    expect(() => normalizeT3McpUrl("https://example.com/mcp?token=1")).toThrow(/query/);
    expect(() => normalizeT3McpUrl("https://example.com/other")).toThrow(/path must be \/mcp/);
  });
});
