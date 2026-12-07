import { describe, expect, it } from "vitest";
import { buildAiRouterEndpointUrl, buildClefRequest, resolveClefModelSelector, validateClefResponse } from "../src/t3/router";
import { CF_BASE, CLEF_MODEL, LEVELS, TASK, EFFORTS_BY_LEVEL, clefAnswer } from "./helpers/router-clef";

describe("Clef router style (#BIT-210)", () => {
  it("resolves the model selector from the configured model id", () => {
    expect(resolveClefModelSelector("@cf/cloudflare/clef")).toBe("clef");
    expect(resolveClefModelSelector(" @cf/cloudflare/clef-flash ")).toBe("clef-flash");
    expect(resolveClefModelSelector("clef")).toBe("clef");
    expect(resolveClefModelSelector("@cf/meta/llama-3.1-8b-instruct")).toBeUndefined();
    expect(resolveClefModelSelector("@cf/cloudflare/clef-pro")).toBeUndefined();
  });

  it("builds the same endpoint URL as cloudflare-run", () => {
    expect(buildAiRouterEndpointUrl(CF_BASE, CLEF_MODEL, "cloudflare-clef")).toBe(
      `${CF_BASE}/${CLEF_MODEL}`,
    );
  });

  it("builds model, state and choice questions from the organisation's levels", () => {
    const built = buildClefRequest(
      TASK,
      { levels: LEVELS, effortValuesByLevel: EFFORTS_BY_LEVEL, serialPaths: ["packages/storage-d1/migrations/**"] },
      "clef",
    );
    expect(built).not.toBeNull();
    expect(built?.body.model).toBe("clef");
    expect(built?.body.state).toMatchObject({
      title: "Fix typo in README",
      labels: ["docs"],
      serialPaths: ["packages/storage-d1/migrations/**"],
    });
    expect(built?.body.questions).toEqual({
      level: {
        type: "choice",
        instructions: expect.any(String) as string,
        criteria: {
          cheap: "Cheap: Small, well-scoped edits",
          standard: "Standard: Everyday feature work",
          strong: "Strong: Complex architecture",
        },
      },
      effort: {
        type: "choice",
        instructions: expect.any(String) as string,
        criteria: {
          low: expect.any(String) as string,
          medium: expect.any(String) as string,
          high: expect.any(String) as string,
        },
      },
    });
    // The body must not name the models mapped to levels.
    expect(JSON.stringify(built?.body)).not.toContain("claude");
  });

  it("omits the effort question when fewer than two efforts exist and rejects fewer than two levels", () => {
    const oneEffort = buildClefRequest(
      TASK,
      { levels: LEVELS, effortValuesByLevel: { cheap: ["low"], standard: ["low"], strong: ["low"] } },
      "clef",
    );
    expect(Object.keys(oneEffort?.body.questions ?? {})).toEqual(["level"]);

    const first = LEVELS[0];
    expect(first).toBeDefined();
    expect(buildClefRequest(TASK, { levels: first ? [first] : [] }, "clef")).toBeNull();
  });

  describe("validateClefResponse", () => {
    const built = buildClefRequest(
      TASK,
      { levels: LEVELS, effortValuesByLevel: EFFORTS_BY_LEVEL },
      "clef",
    );

    function validate(raw: unknown, minConfidence?: number) {
      if (!built) throw new Error("expected a built Clef request");
      return validateClefResponse(raw, built, minConfidence);
    }

    it("maps the level and effort answers to a suggestion without touches or parallelism", () => {
      expect(validate(clefAnswer({ effort: "medium" }))).toEqual({
        ok: true,
        suggestion: {
          level: "standard",
          effort: "medium",
          touches: [],
          parallelSafe: false,
          reason: 'Router chose "standard" (82% probability), effort medium',
          confidence: 0.82,
        },
      });
    });

    it("accepts the Cloudflare REST envelope and case-insensitive level keys", () => {
      const outcome = validate({ success: true, result: clefAnswer({ level: " Standard " }) });
      expect(outcome).toMatchObject({ ok: true, suggestion: { level: "standard" } });
    });

    it("drops an effort the chosen level does not offer instead of rejecting the suggestion", () => {
      // "strong" offers only medium and high.
      const outcome = validate(
        clefAnswer({
          level: "strong",
          effort: "low",
          probabilities: { cheap: 0.05, standard: 0.05, strong: 0.9 },
          confidence: 0.9,
        }),
      );
      expect(outcome).toMatchObject({ ok: true, suggestion: { level: "strong" } });
      expect(outcome.ok && outcome.suggestion.effort).toBeUndefined();
    });

    it("reports low confidence below the minimum", () => {
      expect(validate(clefAnswer({ confidence: 0.3 }))).toEqual({
        ok: false,
        failure: { reason: "low_confidence", confidence: 0.3 },
      });
      expect(validate(clefAnswer({ confidence: 0.3 }), 0)).toMatchObject({ ok: true });
    });

    it("rejects an unknown level, a non-string level and an invalid confidence", () => {
      expect(validate(clefAnswer({ level: "genius" }))).toEqual({
        ok: false,
        failure: { reason: "validation_failed", field: "level" },
      });
      expect(validate(clefAnswer({ level: 3 }))).toEqual({
        ok: false,
        failure: { reason: "validation_failed", field: "level" },
      });
      expect(validate(clefAnswer({ confidence: 85 }))).toEqual({
        ok: false,
        failure: { reason: "validation_failed", field: "confidence" },
      });
    });

    it("rejects malformed and failed responses", () => {
      for (const raw of [
        null,
        "text",
        [],
        { success: false, result: {} },
        { model: "clef", answers: "nope" },
        { model: "clef", answers: {} },
        { model: "clef", answers: { level: { type: "noul", noul: 0.9 } } },
      ]) {
        expect(validate(raw)).toEqual({ ok: false, failure: { reason: "bad_response_shape" } });
      }
    });
  });
});
