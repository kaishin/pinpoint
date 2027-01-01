import {describe, expect, it} from "vitest";
import {buildExportData, renderMarkdown} from "../src/lib/export";
import {MarkdownDocument} from "../src/lib/markdown";
import {flushEditorState} from "../src/lib/pins";
import type {AnyComment, ExportSourceDocument} from "../src/lib/types";

const markdown = "# Plan\n\nShip **the\nthing** now.\n\n```js\nlet a;\n```\n";

function documentWith(quotes: string[], id = "doc-1"): ExportSourceDocument {
  const parsed = new MarkdownDocument(markdown);
  return {
    id,
    file: "plan.md",
    path: "docs/plan.md",
    absolutePath: `/repo/${id}/plan.md`,
    sha256: "ab".repeat(32),
    type: "text/markdown",
    bytes: markdown.length,
    parsed,
    comments: quotes.map((quote, index) => {
      const start = parsed.text.indexOf(quote);
      return {
        id: `${id}/c-${index + 1}`,
        number: index + 1,
        start,
        end: start + quote.length,
        text: "Why?\n```\n# not a heading",
        createdAt: "",
        updatedAt: ""
      };
    })
  };
}

describe("document comments", () => {
  it("exports the quote, the exact position, and the source", () => {
    const data = buildExportData([], {documents: [documentWith(["the\nthing"])]});
    expect(data.documents![0]).toMatchObject({absolutePath: "/repo/doc-1/plan.md", lines: 8});
    expect(data.documents![0]!.comments[0]).toEqual({
      id: "doc-1/c-1",
      number: 1,
      quote: "the\nthing",
      startLine: 3,
      startColumn: 8,
      endLine: 4,
      endColumn: 6,
      source: "the\nthing",
      text: "Why?\n```\n# not a heading"
    });
  });

  it("leaves the export of images alone when no document is open", () => {
    expect(Object.keys(buildExportData([], {documents: []}))).toEqual([
      "schema", "createdAt", "coordinateSpace", "images"
    ]);
  });

  it("writes Markdown that hostile text cannot break", () => {
    const text = renderMarkdown(
      buildExportData([], {documents: [documentWith(["let a;"]), documentWith([], "doc-2")]})
    );
    expect(text).toContain("### #1 — line 7 · 7:1–7:7");
    expect(text).toContain("````markdown\nlet a;\n````");
    expect(text).toContain("````text\nWhy?\n```\n# not a heading\n````");
    expect(text).toContain("- doc-2: `docs/plan.md` (8 lines,");
    expect(text).not.toContain("image pixels");
    expect(text).not.toContain("No images.");
  });

  it("numbers a typed draft like a pin and keeps its passage", () => {
    const result = flushEditorState<AnyComment>({
      images: [{id: "doc-1", nextPinNumber: 3, comments: []}],
      draftPin: {imageId: "doc-1", number: 3, start: 4, end: 9},
      editingImageId: "doc-1",
      editingCommentId: null,
      editorText: "Shorter",
      now: "now"
    });
    expect(result.nextPinNumber).toBe(4);
    expect(result.comment).toEqual({
      id: "doc-1/c-3", number: 3, start: 4, end: 9, text: "Shorter", createdAt: "now", updatedAt: "now"
    });
  });
});
