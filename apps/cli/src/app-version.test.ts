import { describe, expect, it } from "vitest";

describe("application version", () => {
  it("is the root package.json version injected at build time", () => {
    expect(__APP_VERSION__).toMatch(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  });
});
