import { render, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { trackEvent } from "../services/analytics";
import { LandingPage } from "./LandingPage";

vi.mock("../services/analytics", () => ({ trackEvent: vi.fn() }));

describe("landing CTA analytics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("tracks the hero CTA with its location and destination", async () => {
    render(<LandingPage />);
    const hero = document.getElementById("hero");
    if (!hero) throw new Error("Hero section is missing");
    await userEvent.click(within(hero).getByRole("link", { name: "Start free" }));
    expect(trackEvent).toHaveBeenCalledWith("cta_click", { location: "hero", destination: "app" });
  });

  it("tracks the pricing CTA under the plan that owns it", async () => {
    render(<LandingPage />);
    const pricing = document.getElementById("pricing");
    if (!pricing) throw new Error("Pricing section is missing");
    await userEvent.click(within(pricing).getByRole("link", { name: "Connect in Settings" }));
    expect(trackEvent).toHaveBeenCalledWith("cta_click", { location: "pricing_cloud", destination: "settings" });
  });
});
