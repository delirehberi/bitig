import { beforeEach, describe, expect, it } from "vitest";
import { registerAndVerify, req, setUp } from "./helpers/multi-user";

describe("dashboard away-summary cursor", () => {
  beforeEach(setUp);

  it("keeps the per-user cursor stable on reads and advances it only on dismissal", async () => {
    const firstUser = await registerAndVerify({
      email: "away-summary@bitig.test",
      username: "awaysummary",
      displayName: "Away Summary",
    });
    const secondUser = await registerAndVerify({
      email: "away-summary-other@bitig.test",
      username: "awaysummaryother",
      displayName: "Another Summary",
    });

    const firstRead = await req("/api/me/where-you-left-off", { cookie: firstUser.cookie });
    expect(firstRead.status).toBe(200);
    const originalCursor = (await firstRead.json<{ lastDismissedAt: string }>()).lastDismissedAt;

    const secondRead = await req("/api/me/where-you-left-off", { cookie: firstUser.cookie });
    expect((await secondRead.json<{ lastDismissedAt: string }>()).lastDismissedAt).toBe(originalCursor);

    const otherRead = await req("/api/me/where-you-left-off", { cookie: secondUser.cookie });
    expect((await otherRead.json<{ lastDismissedAt: string }>()).lastDismissedAt).not.toBe(originalCursor);

    const dismissed = await req("/api/me/where-you-left-off/dismiss", { method: "POST", cookie: firstUser.cookie });
    expect(dismissed.status).toBe(200);
    const dismissedCursor = (await dismissed.json<{ lastDismissedAt: string }>()).lastDismissedAt;
    expect(Date.parse(dismissedCursor)).toBeGreaterThanOrEqual(Date.parse(originalCursor));

    const afterDismissal = await req("/api/me/where-you-left-off", { cookie: firstUser.cookie });
    expect((await afterDismissal.json<{ lastDismissedAt: string }>()).lastDismissedAt).toBe(dismissedCursor);

    const unauthenticated = await req("/api/me/where-you-left-off");
    expect(unauthenticated.status).toBe(401);
  });
});
