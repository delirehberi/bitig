import { afterEach, describe, expect, it, vi } from "vitest";
import { parseStoredBasket, toggleBasketCode } from "./task-basket";

describe("toggleBasketCode", () => {
  it("appends a code that is not in the basket, keeping insertion order", () => {
    expect(toggleBasketCode(["BIT-1"], "BIT-2")).toEqual(["BIT-1", "BIT-2"]);
  });

  it("removes a code that is already in the basket", () => {
    expect(toggleBasketCode(["BIT-1", "BIT-2"], "BIT-1")).toEqual(["BIT-2"]);
  });
});

describe("parseStoredBasket", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns an empty basket when nothing is stored", () => {
    expect(parseStoredBasket(null)).toEqual([]);
  });

  it("normalises codes, drops invalid entries, and removes duplicates", () => {
    const raw = JSON.stringify(["bit-64", "BIT-64", "not a code", 42, null, "BIT-0", "BIT-7"]);
    expect(parseStoredBasket(raw)).toEqual(["BIT-64", "BIT-7"]);
  });

  it("returns an empty basket for corrupt JSON and logs the problem", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(parseStoredBasket("{not json")).toEqual([]);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("returns an empty basket when the stored value is not an array", () => {
    expect(parseStoredBasket(JSON.stringify({ "BIT-1": true }))).toEqual([]);
  });
});
