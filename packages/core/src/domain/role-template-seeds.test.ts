import { describe, expect, it } from "vitest";
import { ROLE_TEMPLATE_SEEDS, RoleTemplateIdSchema } from "./role-template-seeds";

describe("RoleTemplateIdSchema", () => {
  it("accepts a seeded role template ID", () => {
    expect(RoleTemplateIdSchema.safeParse(ROLE_TEMPLATE_SEEDS[0]?.id).success).toBe(true);
  });

  it("rejects an ID that is not a seeded role template", () => {
    expect(RoleTemplateIdSchema.safeParse("01a30000-0000-7000-8000-0000000000ff").success).toBe(false);
  });
});
