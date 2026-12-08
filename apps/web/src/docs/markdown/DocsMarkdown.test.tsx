import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DocsMarkdown } from "./DocsMarkdown";

const HEADINGS = [
  { level: 2, text: "Install", id: "install" },
  { level: 3, text: "Requirements", id: "requirements" },
] as const;

describe("DocsMarkdown", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("gives h2/h3 headings the loader's IDs and a permalink anchor", () => {
    const body = "## Install\n\n```\n## Install\n```\n\n### Requirements";
    render(<DocsMarkdown body={body} headings={HEADINGS} />);

    const install = screen.getByRole("heading", { level: 2, name: /Install/ });
    expect(install).toHaveAttribute("id", "install");
    expect(screen.getByRole("link", { name: "Link to Install" })).toHaveAttribute("href", "#install");
    expect(screen.getByRole("heading", { level: 3, name: /Requirements/ })).toHaveAttribute("id", "requirements");
  });

  it("renders callouts with their label", () => {
    render(<DocsMarkdown body={"> [!TIP]\n> Use the CLI."} headings={[]} />);
    expect(screen.getByLabelText("Tip")).toHaveTextContent("Use the CLI.");
  });

  it("copies a code block and shows feedback, then resets", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    render(<DocsMarkdown body={"```bash\nmake check\n```"} headings={[]} />);
    expect(screen.getByText("bash")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    await act(() => Promise.resolve());
    expect(writeText).toHaveBeenCalledWith("make check");
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
  });

  it("shows a failure message when the clipboard rejects", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.reject(new Error("denied")));
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    render(<DocsMarkdown body={"```\nx\n```"} headings={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(await screen.findByRole("button", { name: "Copy failed" })).toBeInTheDocument();
  });

  it("never turns unsafe link targets or raw HTML into live markup", () => {
    const body = "[bad](javascript:alert) and <script>x</script> and [docs](/docs/features/tasks)";
    const { container } = render(<DocsMarkdown body={body} headings={[]} />);

    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
    expect(container.textContent).toContain("bad and <script>x</script>");
    expect(screen.getByRole("link", { name: "docs" })).toHaveAttribute("href", "/docs/features/tasks");
  });
});
