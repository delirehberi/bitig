import indexCss from "../index.css?inline";
import tokensCss from "./tokens.css?inline";
import { describe, expect, it } from "vitest";

describe("typography tokens", () => {
  it("defines --text-2xs in tokens.css and emits the .text-2xs utility from index.css", () => {
    expect(tokensCss).toMatch(/--text-2xs:\s*0\.6875rem\s*;/);
    expect(indexCss).toContain(".text-2xs");
    expect(indexCss).toMatch(/font-size:\s*var\(--text-2xs\)/);
  });

  it("defines .bitig-typing-dot animation with a prefers-reduced-motion fallback", () => {
    expect(tokensCss).toContain("@keyframes bitig-typing-dot");
    expect(tokensCss).toContain(".bitig-typing-dot");
    expect(tokensCss).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.bitig-typing-dot[\s\S]*animation:\s*none\s*;/,
    );
  });
});
