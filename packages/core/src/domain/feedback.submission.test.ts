import { describe, expect, it } from "vitest";
import { ValidationError } from "./errors";
import {
  FEEDBACK_SUBMISSION_BODY_MAX,
  FEEDBACK_SUBMISSION_TITLE_MAX,
  FeedbackSubmissionInputSchema,
  validateFeedbackSubmissionForForm,
} from "./feedback";

describe("FeedbackSubmissionInputSchema & form field validation", () => {
  it("enforces title max 200 chars, body max 5,000 chars, and plain-text sanitization", () => {
    const valid = FeedbackSubmissionInputSchema.parse({
      title: "  Export button\r\ndoes not respond\x00  ",
      body: "First line\r\nSecond line\x07",
      submitterEmail: "",
      submitterName: "   ",
      category: "",
      pageUrl: "",
    });

    expect(valid).toEqual({
      title: "Export button does not respond",
      body: "First line\nSecond line",
      submitterEmail: undefined,
      submitterName: undefined,
      category: undefined,
      pageUrl: undefined,
    });

    expect(
      FeedbackSubmissionInputSchema.safeParse({
        title: "x".repeat(FEEDBACK_SUBMISSION_TITLE_MAX),
        body: "y".repeat(FEEDBACK_SUBMISSION_BODY_MAX),
      }).success,
    ).toBe(true);

    expect(
      FeedbackSubmissionInputSchema.safeParse({
        title: "x".repeat(FEEDBACK_SUBMISSION_TITLE_MAX + 1),
        body: "ok",
      }).success,
    ).toBe(false);

    expect(
      FeedbackSubmissionInputSchema.safeParse({
        title: "ok",
        body: "y".repeat(FEEDBACK_SUBMISSION_BODY_MAX + 1),
      }).success,
    ).toBe(false);

    expect(
      FeedbackSubmissionInputSchema.safeParse({
        title: "   ",
        body: "ok",
      }).success,
    ).toBe(false);
  });

  it("enforces form field toggles (email off/optional/required, name, category options)", () => {
    const formRequiredEmail = {
      fields: {
        email: "required" as const,
        name: false,
        categories: ["Bug", "Idea"],
      },
    };

    expect(() =>
      validateFeedbackSubmissionForForm(formRequiredEmail, {
        title: "Crash on login",
        body: "Happens on Safari",
      }),
    ).toThrow(ValidationError);

    expect(() =>
      validateFeedbackSubmissionForForm(formRequiredEmail, {
        title: "Crash on login",
        body: "Happens on Safari",
        submitterEmail: "user@example.com",
        submitterName: "Not allowed",
      }),
    ).toThrow(ValidationError);

    expect(() =>
      validateFeedbackSubmissionForForm(formRequiredEmail, {
        title: "Crash on login",
        body: "Happens on Safari",
        submitterEmail: "user@example.com",
        category: "Unknown",
      }),
    ).toThrow(ValidationError);

    const accepted = validateFeedbackSubmissionForForm(formRequiredEmail, {
      title: "Crash on login",
      body: "Happens on Safari",
      submitterEmail: "user@example.com",
      category: "Bug",
    });
    expect(accepted.submitterEmail).toBe("user@example.com");
    expect(accepted.category).toBe("Bug");

    const formEmailOff = {
      fields: {
        email: "off" as const,
        name: true,
        categories: [],
      },
    };
    expect(() =>
      validateFeedbackSubmissionForForm(formEmailOff, {
        title: "Hello",
        body: "Details",
        submitterEmail: "user@example.com",
      }),
    ).toThrow(ValidationError);
  });
});
