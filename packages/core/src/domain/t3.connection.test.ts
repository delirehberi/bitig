import { describe, expect, it } from "vitest";
import { computeT3ConnectionStatus } from "./t3";

describe("computeT3ConnectionStatus", () => {
  const now = Date.parse("2026-11-01T12:00:00.000Z");

  it("returns connected: false when record is null", () => {
    expect(computeT3ConnectionStatus(null, now)).toEqual({ connected: false });
  });

  it("flags expiringSoon when under 5 days remain", () => {
    const fourDaysMs = 4 * 24 * 60 * 60 * 1000;
    const status = computeT3ConnectionStatus(
      {
        mcpUrl: "https://t3.example.com/mcp",
        issuer: "https://t3.example.com",
        scope: "orchestration:read orchestration:operate",
        connectedAt: now - 26 * 24 * 60 * 60 * 1000,
        expiresAt: now + fourDaysMs,
      },
      now,
    );
    expect(status.connected).toBe(true);
    expect(status.expiringSoon).toBe(true);
    expect(status.expired).toBe(false);
    expect(status.expiresInDays).toBe(4);
  });

  it("flags expired when expiresAt is in the past", () => {
    const status = computeT3ConnectionStatus(
      {
        mcpUrl: "https://t3.example.com/mcp",
        issuer: "https://t3.example.com",
        connectedAt: now - 31 * 24 * 60 * 60 * 1000,
        expiresAt: now - 1000,
      },
      now,
    );
    expect(status.expired).toBe(true);
    expect(status.expiringSoon).toBe(false);
    expect(status.expiresInDays).toBe(0);
  });
});
