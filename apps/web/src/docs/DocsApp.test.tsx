import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocsPageContent } from "virtual:bitig-docs-manifest";
import { App } from "../App";

interface FixturePage {
  readonly slug: string;
  readonly title: string;
  readonly section: "overview" | "features";
  readonly path: string;
  readonly version: string;
}

const fixtures = vi.hoisted(() => {
  const pagesByVersion: Readonly<Record<string, readonly FixturePage[]>> = {
    v1: [
      { slug: "", title: "Docs home", section: "overview", path: "/docs", version: "v1" },
      { slug: "features/tasks", title: "Tasks", section: "features", path: "/docs/features/tasks", version: "v1" },
      {
        slug: "features/new-only",
        title: "New only",
        section: "features",
        path: "/docs/features/new-only",
        version: "v1",
      },
    ],
    v0: [
      { slug: "", title: "Legacy home", section: "overview", path: "/docs/v0", version: "v0" },
      {
        slug: "features/tasks",
        title: "Legacy tasks",
        section: "features",
        path: "/docs/v0/features/tasks",
        version: "v0",
      },
    ],
  };
  return { pagesByVersion };
});

vi.mock("virtual:bitig-docs-manifest", () => {
  const { pagesByVersion } = fixtures;
  const itemOf = (page: FixturePage, order: number) => ({
    slug: page.slug,
    title: page.title,
    description: `${page.title} description`,
    section: page.section,
    order,
    path: page.path,
    rawMarkdownPath: `${page.path}.md`,
    sourcePath: `docs/site/${page.version}/${page.slug === "" ? "index" : page.slug}.md`,
  });
  const navigationFor = (version: string, pages: readonly FixturePage[]) => {
    const items = pages.map(itemOf);
    const overview = items.find((item) => item.slug === "");
    if (overview === undefined) throw new Error(`fixture ${version} needs an overview page`);
    return {
      version,
      overview,
      sections: [
        { id: "features" as const, label: "Features", items: items.filter((item) => item.section === "features") },
      ],
      flatPages: items,
    };
  };
  const searchIndexFor = (pages: readonly FixturePage[]) =>
    pages.map((page) => ({
      slug: page.slug,
      title: page.title,
      description: `${page.title} description`,
      section: page.section,
      sectionLabel: page.section === "features" ? "Features" : "Overview",
      headings: [],
      keywords: [],
      path: page.path,
    }));
  const manifest = {
    latest: "v1",
    versions: [
      { id: "v1", label: "v1.x", status: "latest", dir: "current" },
      { id: "v0", label: "v0.x", status: "archived", dir: "v0" },
    ],
    navigation: {
      v1: navigationFor("v1", pagesByVersion.v1 ?? []),
      v0: navigationFor("v0", pagesByVersion.v0 ?? []),
    },
    searchIndexes: {
      v1: searchIndexFor(pagesByVersion.v1 ?? []),
      v0: searchIndexFor(pagesByVersion.v0 ?? []),
    },
  };
  const loadDocsPage = (version: string, slug = ""): Promise<DocsPageContent | null> => {
    const page = (pagesByVersion[version] ?? []).find((candidate) => candidate.slug === slug);
    if (!page) return Promise.resolve(null);
    return Promise.resolve({
      ...itemOf(page, 0),
      version,
      keywords: [],
      headings: [{ level: 2, text: "Create a task", id: "create-a-task" }],
      body: "## Create a task\n\nRun the command:\n\n```bash\nbitig tasks add\n```",
      rawMarkdown: `---\ntitle: ${page.title}\n---\n\n## Create a task`,
    });
  };
  const normalizeDocsSlug = (slug?: string) => (slug ?? "").replace(/^\/+|\/+$/g, "");
  return { docsManifest: manifest, loadDocsPage, normalizeDocsSlug };
});

function openDocs(path: string): void {
  window.history.replaceState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

describe("docs site (BIT-413)", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/");
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(() => Promise.reject(new Error("unexpected fetch"))),
    );
  });

  it("renders /docs without any Worker API call", async () => {
    openDocs("/docs/features/tasks");
    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "Tasks" })).toBeInTheDocument();
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it("redirects an explicit latest-version URL to the unversioned one, keeping the query and hash", async () => {
    openDocs("/docs/v1/features/tasks?x=1#create-a-task");
    render(<App />);

    await screen.findByRole("heading", { level: 1, name: "Tasks" });
    expect(window.location.pathname).toBe("/docs/features/tasks");
    expect(window.location.search).toBe("?x=1");
    expect(window.location.hash).toBe("#create-a-task");
  });

  it("switches version and keeps the page when the target has it", async () => {
    openDocs("/docs/features/tasks");
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "Tasks" });

    await userEvent.selectOptions(screen.getByLabelText("Documentation version"), "v0");

    expect(await screen.findByRole("heading", { level: 1, name: "Legacy tasks" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/docs/v0/features/tasks");
    expect(screen.getByRole("note")).toHaveTextContent("archived v0.x documentation");
  });

  it("falls back to the target version's index with a notice when the page is missing there", async () => {
    openDocs("/docs/features/new-only");
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "New only" });

    await userEvent.selectOptions(screen.getByLabelText("Documentation version"), "v0");

    expect(await screen.findByRole("heading", { level: 1, name: "Legacy home" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/docs/v0");
    expect(screen.getByRole("status")).toHaveTextContent("is not in v0.x");
  });

  it("shows the Docs 404 for an unknown slug", async () => {
    openDocs("/docs/features/does-not-exist");
    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "Documentation page not found" })).toBeInTheDocument();
  });

  it("searches only the active version and navigates with the keyboard", async () => {
    openDocs("/docs/v0/features/tasks");
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "Legacy tasks" });

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Search documentation" });
    const options = within(dialog).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining("Legacy tasks")]),
    );
    expect(options.some((option) => option.textContent.includes("New only"))).toBe(false);

    await userEvent.type(within(dialog).getByRole("combobox"), "legacy");
    expect(within(dialog).getAllByRole("option")).toHaveLength(2);
    fireEvent.keyDown(within(dialog).getByRole("combobox"), { key: "Enter" });

    expect(await screen.findByRole("heading", { level: 1, name: "Legacy home" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/docs/v0");
  });

  it("copies the page as Markdown and shows feedback", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    openDocs("/docs/features/tasks");
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "Tasks" });

    fireEvent.click(screen.getByRole("button", { name: "Copy as Markdown" }));

    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("## Create a task"));
    expect(await screen.findByRole("button", { name: "Copied Markdown" })).toBeInTheDocument();
  });
});
