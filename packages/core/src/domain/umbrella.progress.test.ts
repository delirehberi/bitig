import { describe, expect, it } from "vitest";
import { formatUmbrellaProgress } from "./umbrella";

describe("umbrella domain helpers (#BIT-191, #BIT-195)", () => {
describe("formatUmbrellaProgress", () => {
    it("formats running, merged, and done counts cleanly", () => {
      expect(formatUmbrellaProgress({ total: 5, running: 2, merged: 1, done: 1 })).toBe(
        "2 of 5 running, 1 merged",
      );
      expect(formatUmbrellaProgress({ total: 5, running: 2, merged: 0, done: 0 })).toBe(
        "2 of 5 running",
      );
      expect(formatUmbrellaProgress({ total: 5, running: 0, merged: 3, done: 4 })).toBe(
        "0 of 5 running, 3 merged",
      );
      expect(formatUmbrellaProgress({ total: 5, running: 0, merged: 0, done: 2 })).toBe(
        "0 of 5 running, 2 done",
      );
      expect(formatUmbrellaProgress({ total: 5, running: 0, merged: 0, done: 0 })).toBe(
        "0 of 5 running",
      );
    });
  });
});
