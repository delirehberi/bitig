import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { RoadmapTimeline } from "./RoadmapTimeline";
import { ROADMAP_MILESTONES, ROADMAP_SECTION, type RoadmapMilestone } from "./roadmap";

describe("Landing page", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/");
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(() =>
        Promise.resolve(Response.json({ status: "ok", version: "0.4.1", storageMode: "cloudflare" })),
      ),
    );
  });

  it("is served at / without calling the Worker", () => {
    render(<App />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Your people and AI agents, working as one team." }),
    ).toBeInTheDocument();
    expect(screen.getByText("The AI-native workplace")).toBeInTheDocument();
    expect(screen.getByText("No credit card required. Open source.")).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("covers the managed, T3 Cloud Hosts, self-hosted and free-tier messages", () => {
    render(<App />);

    expect(screen.getByRole("heading", { level: 2, name: "Run it our way, or yours." })).toBeInTheDocument();
    expect(screen.getByText("“I wanted a workplace, not another chat window.”")).toBeInTheDocument();
    const hero = screen.getByRole("region", { name: "Your people and AI agents, working as one team." });
    expect(within(hero).getByRole("link", { name: "Start free" })).toHaveAttribute("href", "/app");
    expect(screen.queryByText(/MCP requests/)).not.toBeInTheDocument();

    const hosting = screen.getByRole("region", { name: "Run it our way, or yours." });
    expect(within(hosting).getByRole("heading", { level: 3, name: "T3 Cloud Hosts" })).toBeInTheDocument();
    expect(within(hosting).getByText("Isolated execution environment per project")).toBeInTheDocument();
    expect(within(hosting).getByText("Clone your Git repository directly into the cloud host")).toBeInTheDocument();
    expect(
      within(hosting).getByText("Configure ACP & T3 Code agents with your own credentials (BYOK)"),
    ).toBeInTheDocument();
    expect(within(hosting).getByRole("link", { name: "Connect in Settings" })).toHaveAttribute("href", "/settings");
    expect(
      within(hosting).getByText("Anyone can register or sign in with Nostr. Only admin access is allowlisted."),
    ).toBeInTheDocument();

    const pricing = screen.getByRole("region", { name: "Free to start. Free forever to self-host." });
    expect(within(pricing).getByRole("heading", { level: 3, name: "T3 Cloud Hosts" })).toBeInTheDocument();
    expect(within(pricing).getByText("T3 Code Cloud")).toBeInTheDocument();
    expect(within(pricing).queryByText("Upcoming")).not.toBeInTheDocument();
    expect(within(pricing).getByRole("link", { name: "Connect in Settings" })).toHaveAttribute("href", "/settings");
    expect(within(pricing).getByText("AI team roles and router")).toBeInTheDocument();
    expect(within(pricing).getByText("Isolated execution environment per project")).toBeInTheDocument();
    expect(within(pricing).getByText("Clone your Git repository directly into the cloud host")).toBeInTheDocument();
    expect(
      within(pricing).getByText("Configure ACP & T3 Code agents with your own credentials (BYOK)"),
    ).toBeInTheDocument();
    expect(within(pricing).getByText("Open source (MIT)")).toBeInTheDocument();
  });

  it("renders the public product roadmap with navigation anchors, seven milestones, and registration CTA", () => {
    render(<App />);

    const headerNav = screen.getByRole("navigation", { name: "Landing" });
    expect(within(headerNav).getByRole("link", { name: "Roadmap" })).toHaveAttribute("href", "#roadmap");

    const footerNav = screen.getByRole("navigation", { name: "Footer" });
    expect(within(footerNav).getByRole("link", { name: "Roadmap" })).toHaveAttribute("href", "#roadmap");

    const roadmap = screen.getByRole("region", { name: ROADMAP_SECTION.title });
    expect(roadmap).toHaveAttribute("id", "roadmap");
    expect(within(roadmap).getByText(ROADMAP_SECTION.eyebrow)).toBeInTheDocument();
    expect(within(roadmap).getByText(ROADMAP_SECTION.lead)).toBeInTheDocument();
    expect(within(roadmap).getByText(ROADMAP_SECTION.tagline)).toBeInTheDocument();
    expect(within(roadmap).getByRole("link", { name: ROADMAP_SECTION.ctaLabel })).toHaveAttribute("href", "/register");

    const list = within(roadmap).getByRole("list", { name: "Product roadmap milestones" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(7);

    const titles = items.map((item) => within(item).getByRole("heading", { level: 3 }).textContent);
    expect(titles).toEqual([
      "MCP-first Task Manager",
      "T3Code-backed AI Agent Orchestration",
      "bitig-agent",
      "Simplified User Experience",
      "Bitig AI Credits",
      "On-demand Cloud Execution",
      "AI-native Workplace",
    ]);

    const itemAt = (index: number): HTMLElement => {
      const item = items[index];
      if (!item) throw new Error(`Expected roadmap item at index ${String(index)}`);
      return item;
    };

    expect(within(itemAt(0)).getByText("Completed")).toBeInTheDocument();
    expect(within(itemAt(1)).getByText("Completed")).toBeInTheDocument();
    expect(itemAt(2)).toHaveAttribute("aria-current", "step");
    expect(within(itemAt(2)).getByText("Upcoming")).toBeInTheDocument();
    expect(within(itemAt(2)).getByText("Target release: December 7–13, 2026")).toBeInTheDocument();
    expect(within(itemAt(2)).getByRole("article")).toHaveAttribute("data-highlighted", "true");
    expect(within(itemAt(3)).getByText("Up next")).toBeInTheDocument();
    expect(within(itemAt(4)).getByText("Planned")).toBeInTheDocument();
    expect(within(itemAt(5)).getByText("Planned")).toBeInTheDocument();
    expect(within(itemAt(6)).getByText("Long-term vision")).toBeInTheDocument();

    // Only the highlighted bitig-agent milestone carries a target date; subsequent milestones stay undated.
    expect(within(roadmap).getAllByText(/^Target release:/)).toHaveLength(1);
    expect(ROADMAP_MILESTONES.filter((milestone) => milestone.targetDate !== undefined)).toHaveLength(1);
  });

  it("sorts and renders arbitrary milestone configurations without changing the timeline component", () => {
    const customMilestones: readonly RoadmapMilestone[] = [
      {
        id: "second",
        order: 2,
        status: "planned",
        title: "Second milestone",
        description: "Planned later.",
      },
      {
        id: "first",
        order: 1,
        status: "upcoming",
        highlighted: true,
        targetDate: "Q1 2027",
        title: "First milestone",
        description: "Highlighted first.",
      },
    ];

    render(<RoadmapTimeline milestones={customMilestones} />);

    const [firstItem, secondItem] = screen.getAllByRole("listitem");
    expect(firstItem).toBeDefined();
    expect(secondItem).toBeDefined();
    if (!firstItem || !secondItem) return;

    expect(within(firstItem).getByRole("heading", { level: 3, name: "First milestone" })).toBeInTheDocument();
    expect(within(firstItem).getByText("Target release: Q1 2027")).toBeInTheDocument();
    expect(firstItem).toHaveAttribute("aria-current", "step");
    expect(within(secondItem).getByRole("heading", { level: 3, name: "Second milestone" })).toBeInTheDocument();
    expect(secondItem).not.toHaveAttribute("aria-current");
    expect(customMilestones[0]?.id).toBe("second");
  });

  it("opens the dashboard from the sign-in link without a reload", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("link", { name: "Sign in" }));

    expect(window.location.pathname).toBe("/app");
    expect(await screen.findByRole("heading", { level: 1, name: "Overview" })).toBeInTheDocument();
  });

  it("routes from the roadmap CTA to /register without a reload", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>((input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.endsWith("/health")) {
          return Promise.resolve(
            Response.json({ status: "ok", version: "0.4.1", storageMode: "cloudflare", passwordLogin: true }),
          );
        }
        return Promise.resolve(Response.json({ authenticated: false }, { status: 401 }));
      }),
    );

    const user = userEvent.setup();
    render(<App />);

    const roadmap = screen.getByRole("region", { name: ROADMAP_SECTION.title });
    await user.click(within(roadmap).getByRole("link", { name: ROADMAP_SECTION.ctaLabel }));

    expect(window.location.pathname).toBe("/register");
    expect(await screen.findByRole("heading", { level: 1, name: "Create Account" })).toBeInTheDocument();
  });
});
