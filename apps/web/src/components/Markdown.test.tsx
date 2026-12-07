import { InMemoryStorage } from "@bitig/core";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Markdown } from "./Markdown";

describe("Markdown tables (BIT-272)", () => {
  it("renders a GFM table with a header row and body rows", () => {
    const sample = ["| Task | Status |", "| --- | :---: |", "| BIT-1 | `done` |", "| BIT-2 | todo |"].join("\n");

    render(<Markdown content={sample} />);

    const table = screen.getByRole("table");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Task", "Status"]);
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(within(rows[1] ?? table).getByText("done", { selector: "code" })).toBeInTheDocument();
    expect(within(rows[2] ?? table).getByText("todo")).toBeInTheDocument();
  });

  it("keeps escaped pipes inside a cell and does not treat a lone pipe line as a table", () => {
    render(<Markdown content={["| a \\| b | c |", "| --- | --- |", "| 1 | 2 |"].join("\n")} />);

    expect(screen.getByRole("columnheader", { name: "a | b" })).toBeInTheDocument();

    render(<Markdown content="a | b without a delimiter row" />);
    expect(screen.queryAllByRole("table")).toHaveLength(1);
  });
});

describe("Markdown", () => {
  it("renders headings, lists, blockquotes, code blocks, and inline formatting", () => {
    const sample = [
      "## Overview",
      "",
      "**Finding:** Check `src/index.ts` and *verify* the output.",
      "",
      "- First item",
      "- Second item",
      "",
      "1. Step one",
      "2. Step two",
      "",
      "> Quoted note",
      "",
      "```ts",
      "const ok = true;",
      "```",
    ].join("\n");

    render(<Markdown content={sample} />);

    expect(screen.getByRole("heading", { level: 2, name: "Overview" })).toBeInTheDocument();
    expect(screen.getByText("Finding:")).toHaveProperty("tagName", "STRONG");
    expect(screen.getByText("src/index.ts")).toHaveProperty("tagName", "CODE");
    expect(screen.getByText("verify")).toHaveProperty("tagName", "EM");
    expect(screen.getByText("First item")).toBeInTheDocument();
    expect(screen.getByText("Step two")).toBeInTheDocument();
    expect(screen.getByText("Quoted note")).toBeInTheDocument();
    expect(screen.getByText("const ok = true;")).toHaveProperty("tagName", "CODE");
  });

  it("renders safe http(s) links and refuses unsafe schemes", () => {
    render(<Markdown content="Visit [Docs](https://example.com/docs) or [Bad](javascript:alert(1))" />);

    const safeLink = screen.getByRole("link", { name: "Docs" });
    expect(safeLink).toHaveAttribute("href", "https://example.com/docs");
    expect(safeLink).toHaveAttribute("target", "_blank");
    expect(safeLink).toHaveAttribute("rel", "noopener noreferrer");

    expect(screen.queryByRole("link", { name: "Bad" })).not.toBeInTheDocument();
    expect(screen.getByText(/\[Bad\]\(javascript:alert\(1\)\)/)).toBeInTheDocument();
  });

  it("renders inline images and storage-resolved attachment previews", async () => {
    const storage = new InMemoryStorage();
    const project = await storage.createProject({ name: "Bitig" });
    const task = await storage.saveTask({ projectId: project.id, title: "Test attachments" });

    const imgAtt = await storage.addAttachment({
      taskId: task.id,
      name: "screenshot.png",
      mimeType: "image/png",
      data: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    });
    const textAtt = await storage.addAttachment({
      taskId: task.id,
      name: "notes.txt",
      mimeType: "text/plain",
      data: "inline log snippet",
    });

    render(
      <Markdown
        storage={storage}
        content={`See ![screenshot.png](/api/attachments/${imgAtt.id}) and [notes.txt](/api/attachments/${textAtt.id})`}
      />,
    );

    const img = await screen.findByRole("img", { name: "screenshot.png" });
    expect(img).toHaveAttribute("src", expect.stringMatching(/^data:image\/png;base64,/));

    expect(await screen.findByRole("link", { name: "notes.txt" })).toHaveAttribute(
      "href",
      `/api/attachments/${textAtt.id}`,
    );
    expect(await screen.findByText("inline log snippet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download notes.txt" })).toBeInTheDocument();
  });
});
