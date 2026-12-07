import { describe, expect, it } from "vitest";
import {
  FEEDBACK_SPAM_SCORE_HIGH_THRESHOLD,
  countFeedbackLinks,
  evaluateFeedbackSpam,
  isHighSpamScore,
  spamScore,
} from "./feedback";

describe("spamScore heuristics", () => {
  it("scores clean feedback low", () => {
    const result = evaluateFeedbackSpam({
      title: "Dark mode contrast on the sidebar",
      body: "The muted labels are hard to read on OLED screens when dark mode is active.",
    });
    expect(result.score).toBe(0);
    expect(result.isSpam).toBe(false);
    expect(result.linkCount).toBe(0);
    expect(result.repeatedText).toBe(false);
    expect(result.matchedBannedWords).toEqual([]);
  });

  it("counts links and scores 3+ links as high spam", () => {
    expect(countFeedbackLinks("See https://a.com and http://b.org and www.c.net")).toBe(3);

    const oneLink = spamScore({
      title: "Docs broken link",
      body: "The link at https://docs.example.com/setup returns 404.",
    });
    expect(oneLink).toBeGreaterThan(0);
    expect(isHighSpamScore(oneLink)).toBe(false);

    const threeLinks = evaluateFeedbackSpam({
      title: "Check out https://spam1.example.com",
      body: "Visit https://spam2.example.com and www.spam3.example.com for deals!",
    });
    expect(threeLinks.linkCount).toBe(3);
    expect(threeLinks.score).toBeGreaterThanOrEqual(FEEDBACK_SPAM_SCORE_HIGH_THRESHOLD);
    expect(threeLinks.isSpam).toBe(true);
  });

  it("flags repeated text (duplicate lines, word flooding, character runs)", () => {
    const repeatedLines = evaluateFeedbackSpam({
      title: "Great offer",
      body: "Buy cheap watches now\nBuy cheap watches now\nBuy cheap watches now",
    });
    expect(repeatedLines.repeatedText).toBe(true);
    expect(repeatedLines.isSpam).toBe(true);

    const repeatedWords = evaluateFeedbackSpam({
      title: "Promo",
      body: "bonus bonus bonus bonus bonus bonus",
    });
    expect(repeatedWords.repeatedText).toBe(true);
    expect(repeatedWords.isSpam).toBe(true);

    const charRun = evaluateFeedbackSpam({
      title: "Test",
      body: "aaaaaaaaaaaaaaaaaaaa",
    });
    expect(charRun.repeatedText).toBe(true);
    expect(charRun.score).toBeGreaterThan(0);
  });

  it("scores per-form banned words as high spam", () => {
    const form = {
      bannedWords: ["crypto airdrop", "backlinks"],
    };

    const matched = evaluateFeedbackSpam(
      {
        title: "Partnership inquiry",
        body: "We sell high authority backlinks and SEO packages.",
      },
      form,
    );
    expect(matched.matchedBannedWords).toEqual(["backlinks"]);
    expect(matched.score).toBeGreaterThanOrEqual(FEEDBACK_SPAM_SCORE_HIGH_THRESHOLD);
    expect(matched.isSpam).toBe(true);

    // Substring inside a normal word should not false-positive on word-bounded banned words
    const clean = evaluateFeedbackSpam(
      {
        title: "Button alignment",
        body: "The classic layout works well.",
      },
      { bannedWords: ["ass"] },
    );
    expect(clean.matchedBannedWords).toEqual([]);
    expect(clean.isSpam).toBe(false);
  });
});
