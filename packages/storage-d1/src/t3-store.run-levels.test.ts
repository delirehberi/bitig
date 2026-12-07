import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import { T3D1Store } from "./t3-store";
import { CHILD_TASK_ID, LATER, PROJECT_ID, STARTED_AT } from "./test-helpers/t3-store-fixtures";
import { ORG_B_ID, ORG_B_TASK_ID, setupRunOrchestration } from "./test-helpers/t3-store-orchestration";

describe("T3D1Store run orchestration tables and stores (BIT-185)", () => {
  beforeEach(setupRunOrchestration);

  it("seeds cheap, standard, and strong on first read per organisation, supports default and per-host model bindings, and isolates tenants", async () => {
    const orgA = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const orgB = new T3D1Store(env.DB, ORG_B_ID);

    // Seeded on first read
    const seededA = await orgA.listRunLevels({ now: STARTED_AT });
    expect(seededA.map((l) => ({ key: l.key, label: l.label, order: l.order }))).toEqual([
      { key: "cheap", label: "Cheap", order: 0 },
      { key: "standard", label: "Standard", order: 1 },
      { key: "strong", label: "Strong", order: 2 },
    ]);

    // Connect two hosts in Org A
    const host1 = await orgA.saveConnection({
      id: "host-a",
      mcpUrl: "https://host-a.example.com/mcp",
      issuer: "https://host-a.example.com",
      clientId: "c1",
      encryptedAccessToken: "enc-1",
      tokenIv: "iv-1",
      scope: "mcp:tools",
      expiresAt: LATER,
    });
    const host2 = await orgA.saveConnection({
      id: "host-b",
      mcpUrl: "https://host-b.example.com/mcp",
      issuer: "https://host-b.example.com",
      clientId: "c2",
      encryptedAccessToken: "enc-2",
      tokenIv: "iv-2",
      scope: "mcp:tools",
      expiresAt: LATER,
    });

    // Bind default (hostId: null) and host-specific models
    await orgA.setRunLevelModel({
      levelKey: "standard",
      hostId: null,
      selection: {
        providerInstanceId: "claudeAgent",
        model: "claude-sonnet-4-6",
        options: [{ id: "effort", value: "medium" }],
      },
      now: STARTED_AT,
    });
    // Updating default binding in-place does not duplicate rows
    await orgA.setRunLevelModel({
      levelKey: "standard",
      hostId: null,
      selection: {
        providerInstanceId: "claudeAgent",
        model: "claude-sonnet-4-6",
        options: [{ id: "effort", value: "high" }],
      },
      now: LATER,
    });
    await orgA.setRunLevelModel({
      levelKey: "standard",
      hostId: host1.id,
      selection: {
        providerInstanceId: "codex",
        model: "gpt-5.4",
      },
      now: LATER,
    });

    const bindings = await orgA.listRunLevelModels();
    expect(bindings).toHaveLength(2);

    // Without hostId (or with host2 which has no override), resolves to the default binding
    const defaultStandard = await orgA.getRunLevel("standard");
    expect(defaultStandard?.selection).toEqual({
      providerInstanceId: "claudeAgent",
      model: "claude-sonnet-4-6",
      options: [{ id: "effort", value: "high" }],
    });
    const host2Standard = await orgA.getRunLevel("standard", { hostId: host2.id });
    expect(host2Standard?.selection).toEqual(defaultStandard?.selection);

    // With host1, resolves to host1's specific model binding
    const host1Standard = await orgA.getRunLevel("standard", { hostId: host1.id });
    expect(host1Standard?.selection).toEqual({
      providerInstanceId: "codex",
      model: "gpt-5.4",
    });

    // Adding a custom level in Org A does not leak to Org B
    await orgA.upsertRunLevel({
      key: "review",
      label: "Review",
      description: "Focused review pass",
      order: 3,
      selection: { providerInstanceId: "claudeAgent", model: "claude-opus-4-7" },
      now: LATER,
    });
    expect((await orgA.listRunLevels()).map((l) => l.key)).toEqual([
      "cheap",
      "standard",
      "strong",
      "review",
    ]);
    expect((await orgB.listRunLevels()).map((l) => l.key)).toEqual(["cheap", "standard", "strong"]);
    expect(await orgB.listRunLevelModels()).toEqual([]);
  });

  it("refuses deleting or removing a run level still used by tasks or projects unless a replacement key is passed", async () => {
    const orgA = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const orgB = new T3D1Store(env.DB, ORG_B_ID);

    await orgA.saveTaskRunProfile({
      taskId: CHILD_TASK_ID,
      level: "cheap",
      source: "agent",
      now: STARTED_AT,
    });
    await orgA.upsertProjectRunSettings(PROJECT_ID, {
      defaultRunLevel: "cheap",
      now: STARTED_AT,
    });
    // Org B also uses "cheap" on its own task
    await orgB.saveTaskRunProfile({
      taskId: ORG_B_TASK_ID,
      level: "cheap",
      source: "agent",
      now: STARTED_AT,
    });

    // Refused without replacementKey
    await expect(orgA.deleteRunLevel("cheap")).rejects.toThrow(/still used by 1 task and 1 project/);
    await expect(
      orgA.deleteRunLevel("cheap", { replacementKey: "cheap" }),
    ).rejects.toThrow(/must be different/);
    await expect(
      orgA.deleteRunLevel("cheap", { replacementKey: "nonexistent" }),
    ).rejects.toThrow(/does not exist/);

    // Succeeds with replacementKey and reassigns Org A's task and project without touching Org B
    expect(await orgA.deleteRunLevel("cheap", { replacementKey: "standard", now: LATER })).toBe(true);
    expect((await orgA.listRunLevels()).map((l) => l.key)).toEqual(["standard", "strong"]);
    expect((await orgA.getTaskRunProfile(CHILD_TASK_ID))?.level).toBe("standard");
    expect((await orgA.getProjectRunSettings(PROJECT_ID))?.defaultRunLevel).toBe("standard");
    expect((await orgB.getTaskRunProfile(ORG_B_TASK_ID))?.level).toBe("cheap");

    // Bulk saveRunLevels also enforces replacementKeys when removing a used level
    await expect(
      orgA.saveRunLevels({
        levels: [{ key: "strong", label: "Strong", description: "Only strong left" }],
      }),
    ).rejects.toThrow(/still used by tasks or projects/);

    const saved = await orgA.saveRunLevels({
      levels: [{ key: "strong", label: "Strong", description: "Only strong left" }],
      replacementKeys: { standard: "strong" },
      now: LATER + 1000,
    });
    expect(saved.map((l) => l.key)).toEqual(["strong"]);
    expect((await orgA.getTaskRunProfile(CHILD_TASK_ID))?.level).toBe("strong");
    expect((await orgA.getProjectRunSettings(PROJECT_ID))?.defaultRunLevel).toBe("strong");

    // Cannot delete the last remaining level in an organisation
    await expect(
      orgA.deleteRunLevel("strong", { replacementKey: "standard" }),
    ).rejects.toThrow(/at least one run level/);
  });

  it("persists per-organisation AI router settings with encrypted token fields and tenant isolation", async () => {
    const orgA = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const orgB = new T3D1Store(env.DB, ORG_B_ID);

    expect(await orgA.getAiRouterSettings()).toBeUndefined();

    const saved = await orgA.saveAiRouterSettings({
      baseUrl: "https://api.cloudflare.com/client/v4/accounts/acc-1/ai/run",
      model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      apiStyle: "cloudflare-run",
      encryptedApiToken: "ciphertext-base64",
      tokenIv: "iv-base64",
      tokenLast4: "9f2a",
      enabled: true,
      updatedBy: "emre",
      now: STARTED_AT,
    });
    expect(saved).toEqual({
      orgId: DEFAULT_ORGANISATION_ID,
      baseUrl: "https://api.cloudflare.com/client/v4/accounts/acc-1/ai/run",
      model: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      apiStyle: "cloudflare-run",
      hasToken: true,
      tokenLast4: "9f2a",
      enabled: true,
      updatedBy: "emre",
      updatedAt: "2026-11-03T10:00:00.000Z",
    });

    const rawRecord = await orgA.getAiRouterSettingsRecord();
    expect(rawRecord?.encryptedApiToken).toBe("ciphertext-base64");
    expect(rawRecord?.tokenIv).toBe("iv-base64");

    // Org B cannot see Org A's router settings
    expect(await orgB.getAiRouterSettings()).toBeUndefined();

    // Updating endpoint/model without touching token preserves existing encrypted token
    const updated = await orgA.saveAiRouterSettings({
      baseUrl: "https://router.example.com/v1",
      model: "gpt-4o-mini",
      apiStyle: "openai-chat",
      now: LATER,
    });
    expect(updated).toMatchObject({
      baseUrl: "https://router.example.com/v1",
      model: "gpt-4o-mini",
      apiStyle: "openai-chat",
      hasToken: true,
      tokenLast4: "9f2a",
      enabled: true,
    });

    // Clearing the token removes ciphertext, IV, and tokenLast4
    const cleared = await orgA.saveAiRouterSettings({
      baseUrl: "https://router.example.com/v1",
      model: "gpt-4o-mini",
      apiStyle: "openai-chat",
      clearToken: true,
      enabled: false,
      now: LATER + 1000,
    });
    expect(cleared.hasToken).toBe(false);
    expect(cleared.tokenLast4).toBeUndefined();
    expect(cleared.enabled).toBe(false);
    expect((await orgA.getAiRouterSettingsRecord())?.encryptedApiToken).toBeNull();
  });

});
