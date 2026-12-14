import { describe, expect, it } from "vitest";
import { formatWaitingReason } from "./waiting-reason";

const UUID_A = "01940000-0000-7000-8000-000000000001";
const UUID_B = "01940000-0000-7000-8000-000000000002";

describe("formatWaitingReason", () => {
  it("returns null for empty or whitespace strings", () => {
    expect(formatWaitingReason(null)).toBeNull();
    expect(formatWaitingReason(undefined)).toBeNull();
    expect(formatWaitingReason("   ")).toBeNull();
  });

  it("rewrites raw t3 parentTaskId umbrella git errors into plain words", () => {
    const raw =
      "Launch failed: t3: parentTaskId: Umbrella task BIT-454 has not reported its git metadata (branch, headSha, worktreePath, dirty) via report_t3_git_metadata yet.";
    expect(formatWaitingReason(raw)).toBe("Waiting for BIT-454 to report its git branch and commit");
    expect(
      formatWaitingReason(
        "t3: parentTaskId: Umbrella task BIT-454 must report its git metadata via report_t3_git_metadata",
      ),
    ).toBe("Waiting for BIT-454 to report its git branch and commit");
  });

  it("rewrites dirty umbrella worktree errors into plain words", () => {
    const raw =
      "t3: parentTaskId: Umbrella task BIT-454 has uncommitted tracked changes (dirty: false required before starting children).";
    expect(formatWaitingReason(raw)).toBe("Waiting for BIT-454 to commit its changes first");
  });

  it("rewrites missing or ended umbrella T3 session errors into plain words", () => {
    expect(formatWaitingReason("t3: parentTaskId: Umbrella task BIT-454 has no T3 session yet.")).toBe(
      "Waiting for BIT-454 to start a session first",
    );
    expect(formatWaitingReason("t3: parentTaskId: Umbrella task BIT-454's T3 session is stopped; resume it.")).toBe(
      "BIT-454's session ended and needs to resume first",
    );
  });

  it("strips technical prefixes and jargon from unknown t3 errors", () => {
    expect(formatWaitingReason("Launch failed: t3: parentTaskId: Host is offline via report_t3_git_metadata.")).toBe(
      "Could not start: Host is offline.",
    );
  });

  it("replaces raw dependency UUIDs with task codes when known, or plain fallback when unknown", () => {
    const codes = new Map<string, string>([[UUID_A, "BIT-455"]]);
    expect(formatWaitingReason(`Waiting on dependency ${UUID_A}`, codes)).toBe("Waiting on BIT-455");
    expect(formatWaitingReason(`Waiting on dependency ${UUID_B}`)).toBe("Waiting on a dependency");
    expect(formatWaitingReason(`Dependency ${UUID_A} failed`, codes)).toBe("BIT-455 failed");
    expect(formatWaitingReason(`Dependency ${UUID_B} failed`)).toBe("A dependency failed");
    expect(formatWaitingReason(`Waiting for dependency ${UUID_A} to be merged`, codes)).toBe(
      "Waiting for BIT-455 to be merged",
    );
  });

  it("preserves already plain-word reasons cleanly", () => {
    expect(formatWaitingReason("Waiting for a free lane slot")).toBe("Waiting for a free lane slot");
    expect(formatWaitingReason("Waiting for host capacity")).toBe("Waiting for host capacity");
  });
});
