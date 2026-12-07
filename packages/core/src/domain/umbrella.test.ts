import { describe, expect, it } from "vitest";
import { hasExplicitUmbrellaMarker } from "./umbrella";

describe("umbrella domain helpers (#BIT-191, #BIT-195)", () => {
  describe("hasExplicitUmbrellaMarker", () => {
    it("matches explicit umbrella labels and title markers without false positives on leaf titles", () => {
      expect(hasExplicitUmbrellaMarker({ title: "Umbrella: Run orchestration", labels: [] })).toBe(true);
      expect(hasExplicitUmbrellaMarker({ title: "Run orchestration (umbrella)", labels: [] })).toBe(true);
      expect(hasExplicitUmbrellaMarker({ title: "Parallel Run Umbrella", labels: [] })).toBe(true);
      expect(hasExplicitUmbrellaMarker({ title: "Phase 2 rollout", labels: ["Umbrella"] })).toBe(true);

      expect(
        hasExplicitUmbrellaMarker({
          title: "Run orchestration: umbrella children panel in the web app",
          labels: ["run-orchestration"],
        }),
      ).toBe(false);
    });
  });
});
