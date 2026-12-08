import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { LandingPage } from "./LandingPage";

describe("landing docs links (BIT-413)", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("points the header and footer Docs links at the in-app docs index", () => {
    render(<LandingPage />);
    expect(screen.getAllByRole("link", { name: "Docs" }).map((link) => link.getAttribute("href"))).toEqual(
      expect.arrayContaining(["/docs"]),
    );
  });

  it("sends the self-hosting guide CTA to the self-host tutorial in the docs", () => {
    render(<LandingPage />);
    expect(screen.getByRole("link", { name: "Read the self-hosting guide" })).toHaveAttribute(
      "href",
      "/docs/tutorials/self-host-on-cloudflare",
    );
  });
});
