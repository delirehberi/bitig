import { describe, expect, it } from "vitest";
import { createTestRuntime } from "../testing/fixtures";
import {
  CreateFeedbackFormInputSchema,
  DEFAULT_FEEDBACK_THANK_YOU_TEXT,
  FEEDBACK_CATEGORIES_MAX_COUNT,
  FeedbackFormSchema,
  UpdateFeedbackFormInputSchema,
  applyFeedbackFormPatch,
  buildFeedbackForm,
  cloneFeedbackForm,
  isFeedbackIpHashBlocked,
  normalizeAllowedOrigin,
} from "./feedback";

const ORG_ID = "0192f0c8-7b4a-7c3e-8f12-3456789abcde";

const PROJECT_ID = "0192f0c8-7b4a-7c3e-9f12-3456789abcdf";

describe("FeedbackForm schemas and builders", () => {
  it("applies defaults when building a feedback form", () => {
    const runtime = createTestRuntime();
    const form = buildFeedbackForm(
      {
        projectId: PROJECT_ID,
        name: "  Public Bug Report  ",
      },
      ORG_ID,
      runtime,
    );

    expect(form).toEqual({
      id: "01940000-0000-7000-8000-000000000001",
      orgId: ORG_ID,
      projectId: PROJECT_ID,
      publicId: "019400000000700080000000",
      name: "Public Bug Report",
      title: "Public Bug Report",
      intro: "",
      enabled: true,
      fields: {
        email: "optional",
        name: false,
        categories: [],
      },
      allowedOrigins: [],
      turnstile: true,
      thankYouText: DEFAULT_FEEDBACK_THANK_YOU_TEXT,
      submissionCount: 0,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(FeedbackFormSchema.parse(form)).toEqual(form);
  });

  it("validates fields toggles, categories (max 10), allowedOrigins, defaultLabels, defaultPriority, and accentColor", () => {
    const runtime = createTestRuntime();
    const form = buildFeedbackForm(
      {
        projectId: PROJECT_ID,
        name: "Widget Feedback",
        title: "Send us feedback",
        intro: "Tell us what is working or broken.\r\nPlain text only.",
        enabled: false,
        fields: {
          email: "required",
          name: true,
          categories: ["Bug", "Feature request", "Question"],
          bannedWords: ["Crypto", "CASINO"],
          blockedIpHashes: ["ABCDEF0123456789"],
        },
        allowedOrigins: ["https://example.com/", "http://localhost:3000"],
        turnstile: false,
        defaultLabels: ["triage", "customer"],
        defaultPriority: "high",
        thankYouText: "Thanks! We read every submission.",
        accentColor: "#2563EB",
        bannedWords: ["Viagra"],
        blockedIpHashes: ["FEDCBA9876543210"],
        createdBy: "Emre",
      },
      ORG_ID,
      runtime,
    );

    expect(form.title).toBe("Send us feedback");
    expect(form.intro).toBe("Tell us what is working or broken.\nPlain text only.");
    expect(form.enabled).toBe(false);
    expect(form.fields).toEqual({
      email: "required",
      name: true,
      categories: ["Bug", "Feature request", "Question"],
      bannedWords: ["crypto", "casino"],
      blockedIpHashes: ["abcdef0123456789", "fedcba9876543210"],
    });
    expect(form.allowedOrigins).toEqual(["https://example.com", "http://localhost:3000"]);
    expect(form.turnstile).toBe(false);
    expect(form.defaultLabels).toEqual(["triage", "customer"]);
    expect(form.defaultPriority).toBe("high");
    expect(form.accentColor).toBe("#2563eb");
    expect(form.bannedWords).toEqual(["viagra"]);
    expect(form.blockedIpHashes).toEqual(["abcdef0123456789", "fedcba9876543210"]);
    expect(isFeedbackIpHashBlocked(form, "FEDCBA9876543210")).toBe(true);
    expect(isFeedbackIpHashBlocked(form, "abcdef0123456789")).toBe(true);
    expect(isFeedbackIpHashBlocked(form, "0000111122223333")).toBe(false);
    expect(form.createdBy).toBe("Emre");
  });

  it("rejects more than 10 category options or duplicate categories", () => {
    const elevenCategories = Array.from({ length: FEEDBACK_CATEGORIES_MAX_COUNT + 1 }, (_, i) => `Cat ${String(i)}`);
    expect(
      CreateFeedbackFormInputSchema.safeParse({
        projectId: PROJECT_ID,
        name: "Form",
        fields: { categories: elevenCategories },
      }).success,
    ).toBe(false);

    expect(
      CreateFeedbackFormInputSchema.safeParse({
        projectId: PROJECT_ID,
        name: "Form",
        fields: { categories: ["Bug", "bug"] },
      }).success,
    ).toBe(false);
  });

  it("validates allowedOrigins and rejects paths, queries, non-http protocols, or duplicates", () => {
    expect(normalizeAllowedOrigin("https://bitig.dev/")).toBe("https://bitig.dev");
    expect(normalizeAllowedOrigin("https://bitig.dev/path")).toBeNull();
    expect(normalizeAllowedOrigin("https://bitig.dev?a=1")).toBeNull();
    expect(normalizeAllowedOrigin("javascript:alert(1)")).toBeNull();
    expect(normalizeAllowedOrigin("https://user:pass@bitig.dev")).toBeNull();

    expect(
      CreateFeedbackFormInputSchema.safeParse({
        projectId: PROJECT_ID,
        name: "Form",
        allowedOrigins: ["https://bitig.dev", "https://bitig.dev/"],
      }).success,
    ).toBe(false);
  });

  it("validates accent colour hex codes", () => {
    expect(
      CreateFeedbackFormInputSchema.safeParse({
        projectId: PROJECT_ID,
        name: "Form",
        accentColor: "#fff",
      }).success,
    ).toBe(true);
    expect(
      CreateFeedbackFormInputSchema.safeParse({
        projectId: PROJECT_ID,
        name: "Form",
        accentColor: "red",
      }).success,
    ).toBe(false);
  });

  it("applies form patches and clears nullable optional fields", () => {
    const runtime = createTestRuntime();
    const form = buildFeedbackForm(
      {
        projectId: PROJECT_ID,
        name: "Initial",
        defaultLabels: ["triage"],
        defaultPriority: "low",
        accentColor: "#112233",
        bannedWords: ["spam"],
        blockedIpHashes: ["0123456789abcdef"],
      },
      ORG_ID,
      runtime,
    );

    const updated = applyFeedbackFormPatch(
      form,
      {
        title: "Updated Title",
        enabled: false,
        turnstile: false,
        defaultLabels: null,
        defaultPriority: null,
        accentColor: null,
        bannedWords: null,
        blockedIpHashes: null,
      },
      runtime.clock(),
    );

    expect(updated.title).toBe("Updated Title");
    expect(updated.enabled).toBe(false);
    expect(updated.turnstile).toBe(false);
    expect("defaultLabels" in updated).toBe(false);
    expect("defaultPriority" in updated).toBe(false);
    expect("accentColor" in updated).toBe(false);
    expect("bannedWords" in updated).toBe(false);
    expect("blockedIpHashes" in updated).toBe(false);

    const cloned = cloneFeedbackForm(form);
    expect(cloned).toEqual(form);
    expect(cloned.fields.categories).not.toBe(form.fields.categories);

    expect(UpdateFeedbackFormInputSchema.safeParse({}).success).toBe(false);
  });
});
