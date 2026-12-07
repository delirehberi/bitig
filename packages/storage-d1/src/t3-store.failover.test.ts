import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import { T3D1Store } from "./t3-store";
import {
  CHILD_TASK_ID,
  LATER,
  PARENT_TASK_ID,
  STARTED_AT,
  runInput,
  setupAgentRuns,
} from "./test-helpers/t3-store-fixtures";

function lastLeasing(run: Awaited<ReturnType<T3D1Store["claimAgentRunFailover"]>>): boolean | undefined {
  return run?.providerHistory?.at(-1)?.leasing;
}

describe("T3D1Store umbrella and child runs (BIT-141)", () => {
  beforeEach(setupAgentRuns);

  describe("failover state (BIT-297)", () => {
    const HISTORY = [
      {
        providerInstanceId: "claude",
        model: "opus",
        levelKey: "strong",
        startedAt: "2026-11-03T10:00:00.000Z",
        leftAt: "2026-11-03T11:00:00.000Z",
        leftReason: "usage_limit" as const,
      },
      {
        providerInstanceId: "codex",
        model: "gpt-codex",
        options: [{ id: "reasoningEffort", value: "high" }],
        levelKey: "strong",
        startedAt: "2026-11-03T11:00:00.000Z",
      },
    ];

    async function savedRun(store: T3D1Store) {
      return store.saveAgentRun({
        ...runInput(PARENT_TASK_ID, "thread-parent"),
        state: "failed",
        providerInstanceId: "claude",
        model: "opus",
        modelSource: "profile_level",
        levelKey: "strong",
      });
    }

    it("omits failover fields until set, then keeps the run's level and source when failover moves the model", async () => {
      const store = new T3D1Store(env.DB);
      const run = await savedRun(store);
      expect(run).not.toHaveProperty("resumeAt");
      expect(run).not.toHaveProperty("failoverAttempt");
      expect(run).not.toHaveProperty("transientFailures");
      expect(run).not.toHaveProperty("providerHistory");

      const claimed = await store.claimAgentRunFailover(
        run,
        {
          state: "working",
          resumeAt: "2026-11-03T11:00:30.000Z",
          failoverAttempt: 1,
          transientFailures: 2,
          providerHistory: HISTORY,
          selection: {
            providerInstanceId: "codex",
            model: "gpt-codex",
            options: [{ id: "reasoningEffort", value: "high" }],
          },
          levelKey: "strong",
        },
        LATER,
      );

      expect(claimed).toMatchObject({
        state: "working",
        resumeAt: "2026-11-03T11:00:30.000Z",
        failoverAttempt: 1,
        transientFailures: 2,
        providerHistory: HISTORY,
        providerInstanceId: "codex",
        model: "gpt-codex",
        modelOptions: [{ id: "reasoningEffort", value: "high" }],
        modelSource: "profile_level",
        levelKey: "strong",
        updatedAt: new Date(LATER).toISOString(),
      });
      expect(await store.getAgentRunByTaskId(PARENT_TASK_ID)).toEqual(claimed);
    });

    it("applies a claim once: concurrent, stale and replaced-thread claims are refused", async () => {
      const store = new T3D1Store(env.DB);
      const run = await savedRun(store);

      const results = await Promise.all([
        store.claimAgentRunFailover(run, { state: "limited", resumeAt: "2026-11-03T11:00:30.000Z" }, LATER),
        store.claimAgentRunFailover(run, { state: "limited", resumeAt: "2026-11-03T11:01:00.000Z" }, LATER),
      ]);
      const winners = results.filter((result) => result !== undefined);
      expect(winners).toHaveLength(1);

      // The original observation is stale now (state and resumeAt changed).
      expect(await store.claimAgentRunFailover(run, { failoverAttempt: 1 }, LATER)).toBeUndefined();
      const current = winners[0];
      if (!current) throw new Error("Expected one claim to win");
      expect(
        await store.claimAgentRunFailover({ ...current, threadId: "replaced" }, { failoverAttempt: 1 }, LATER),
      ).toBeUndefined();
      expect(
        await store.claimAgentRunFailover({ ...current, failoverAttempt: 3 }, { failoverAttempt: 4 }, LATER),
      ).toBeUndefined();

      const cleared = await store.claimAgentRunFailover(current, { state: "working", resumeAt: null }, LATER);
      expect(cleared?.state).toBe("working");
      expect(cleared).not.toHaveProperty("resumeAt");
    });

    it("refuses claims for another organisation's run", async () => {
      const store = new T3D1Store(env.DB);
      const run = await savedRun(store);
      const otherOrg = new T3D1Store(env.DB, "01a10000-0000-7000-8000-0000000000ff");
      expect(await otherOrg.claimAgentRunFailover(run, { state: "limited" }, LATER)).toBeUndefined();
      expect((await store.getAgentRunByTaskId(PARENT_TASK_ID))?.state).toBe("failed");
    });

    it("starts a relaunched run without the previous run's failover state", async () => {
      const store = new T3D1Store(env.DB);
      const run = await savedRun(store);
      await store.claimAgentRunFailover(
        run,
        {
          state: "limited",
          resumeAt: "2026-11-03T11:00:30.000Z",
          failoverAttempt: 2,
          transientFailures: 1,
          providerHistory: HISTORY,
        },
        LATER,
      );

      const relaunched = await store.saveAgentRun(runInput(PARENT_TASK_ID, "thread-parent-2"));
      for (const key of ["resumeAt", "failoverAttempt", "transientFailures", "providerHistory"]) {
        expect(relaunched).not.toHaveProperty(key);
        expect(await store.getAgentRunByTaskId(PARENT_TASK_ID)).not.toHaveProperty(key);
      }
    });

    it("enforces host concurrency cap on requireHostSlot while ignoring paused limited runs and counting active leases (#BIT-300)", async () => {
      const store = new T3D1Store(env.DB);
      await store.saveConnection({
        id: "host-1",
        orgId: DEFAULT_ORGANISATION_ID,
        mcpUrl: "https://host-1.test/mcp",
        issuer: "https://host-1.test",
        clientId: "test",
        encryptedAccessToken: "enc",
        tokenIv: "iv",
        scope: "mcp:tools",
        expiresAt: LATER + 60_000,
        now: STARTED_AT,
      });
      await env.DB.prepare("UPDATE t3_connections SET max_parallel_runs = 1 WHERE id = ?").bind("host-1").run();

      const initial = await store.saveAgentRun(runInput(PARENT_TASK_ID, "thread-parent"));
      const paused = await store.claimAgentRunFailover(
        initial,
        {
          state: "limited",
          resumeAt: new Date(LATER).toISOString(),
          providerHistory: [
            {
              providerInstanceId: "claude",
              model: "opus",
              levelKey: "strong",
              startedAt: "2026-11-03T10:00:00.000Z",
              leftAt: "2026-11-03T10:30:00.000Z",
              leftReason: "usage_limit",
            },
          ],
        },
        LATER,
      );
      if (!paused) throw new Error("Expected paused run");
      const active = await store.saveAgentRun(runInput(CHILD_TASK_ID, "thread-child"));
      expect(active.state).toBe("working");

      // Another working run holds the only slot -> requireHostSlot claim is refused without mutating state.
      const leaseUntil = new Date(LATER + 60_000).toISOString();
      const leasedHistory = [
        ...(paused.providerHistory ?? []),
        {
          providerInstanceId: "codex",
          model: "gpt-codex",
          levelKey: "strong",
          startedAt: new Date(LATER).toISOString(),
          leasing: true as const,
        },
      ];
      expect(
        await store.claimAgentRunFailover(
          paused,
          { state: "limited", resumeAt: leaseUntil, providerHistory: leasedHistory, requireHostSlot: true },
          LATER,
        ),
      ).toBeUndefined();
      expect((await store.getAgentRunByTaskId(PARENT_TASK_ID))?.providerHistory).toEqual(paused.providerHistory);

      // Paused limited run (no leasing: true) does NOT hold a slot -> claim succeeds once active run pauses as limited.
      const pausedOther = await store.claimAgentRunFailover(
        active,
        {
          state: "limited",
          resumeAt: new Date(LATER + 120_000).toISOString(),
          providerHistory: [
            {
              providerInstanceId: "claude",
              model: "opus",
              levelKey: "strong",
              startedAt: "2026-11-03T10:00:00.000Z",
              leftAt: "2026-11-03T10:30:00.000Z",
              leftReason: "usage_limit",
            },
          ],
        },
        LATER,
      );
      if (!pausedOther) throw new Error("Expected active run to pause");

      const leased = await store.claimAgentRunFailover(
        paused,
        { state: "limited", resumeAt: leaseUntil, providerHistory: leasedHistory, requireHostSlot: true },
        LATER,
      );
      expect(lastLeasing(leased)).toBe(true);

      // While `leased` holds its continuation lease (`resume_at > now`), the second paused run cannot claim the slot.
      expect(
        await store.claimAgentRunFailover(
          pausedOther,
          {
            state: "limited",
            resumeAt: new Date(LATER + 90_000).toISOString(),
            providerHistory: leasedHistory,
            requireHostSlot: true,
          },
          LATER + 10_000,
        ),
      ).toBeUndefined();

      // Once the lease expires (`resume_at <= now`), it no longer blocks the slot.
      const afterExpiry = await store.claimAgentRunFailover(
        pausedOther,
        {
          state: "limited",
          resumeAt: new Date(LATER + 180_000).toISOString(),
          providerHistory: leasedHistory,
          requireHostSlot: true,
        },
        LATER + 60_001,
      );
      expect(lastLeasing(afterExpiry)).toBe(true);
    });
  });
});
