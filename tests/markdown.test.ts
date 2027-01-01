import {describe, expect, it} from "vitest";
import {
  decodeMarkdown,
  isMarkdownFile,
  MarkdownDocument,
  type RenderNode
} from "../src/lib/markdown";

/** Selects the rendered text and gives the source that it came from. */
function sourceOf(markdown: string, quote: string) {
  const doc = new MarkdownDocument(markdown);
  const start = doc.text.indexOf(quote);
  expect(start, `"${quote}" in ${JSON.stringify(doc.text)}`).toBeGreaterThanOrEqual(0);
  return doc.sourceRange({start, end: start + quote.length});
}

const html = (nodes: RenderNode[]): string =>
  nodes
    .map((node) =>
      "text" in node ? node.text : `<${node.tag}>${html(node.children)}</${node.tag}>`
    )
    .join("");

describe("markdown source positions", () => {
  it("gives the exact line and column, without the markup around the text", () => {
    expect(sourceOf("# Plan\n\nShip **the thing** now.\n", "the thing")).toEqual({
      startLine: 3,
      startColumn: 8,
      endLine: 3,
      endColumn: 17,
      source: "the thing"
    });
  });

  it("keeps markup that lies inside the selection", () => {
    expect(sourceOf("Ship **the** [thing](x.md) now.", "the thing").source).toBe(
      "the** [thing"
    );
  });

  it("finds the right one of two equal passages", () => {
    const doc = new MarkdownDocument("same\n\nsame\n\n> same\n");
    const starts = [...doc.text.matchAll(/same/g)].map((match) => match.index);
    expect(starts.map((start) => doc.sourceRange({start, end: start + 4}).startLine)).toEqual([
      1, 3, 5
    ]);
  });

  it.each([
    ["a \\* b \\\\ c", "* b \\ c", "\\* b \\\\ c"],
    ["x &amp; y &#169; &copy; z", "& y © © z", "&amp; y &#169; &copy; z"],
    ["> one\n> two > three", "two > three", "two > three"],
    ["- a\n  b `c  d` e", "c  d", "c  d"],
    ["`` a`b ``", "a`b", "a`b"],
    ["one `x\ny` two", "x\ny", "x\ny"],
    ["| a | b |\n| - | - |\n| c \\| d | e |", "c | d", "c \\| d"],
    ["see ![the chart](c.png) here", "the chart", "![the chart](c.png)"],
    ["mail me@example.com or you@example.com now", "you@example.com now", "you@example.com now"],
    ["at www.example.com ok", "www.example.com ok", "www.example.com ok"],
    ["emoji 👍🏽 after", "after", "after"]
  ])("maps %j", (markdown, quote, source) => {
    expect(sourceOf(markdown, quote).source).toBe(source);
  });

  it("maps code lines in fences, quotes, lists, and indented blocks", () => {
    expect(sourceOf("```js\nlet a;\n  let b;\n```", "let b;")).toMatchObject({
      startLine: 3,
      startColumn: 3
    });
    expect(sourceOf("> ~~~\n> let a;\n> ~~~", "let a;")).toMatchObject({
      startLine: 2,
      startColumn: 3
    });
    expect(sourceOf("- x\n\n  ```\n  let a;\n  ```", "let a;")).toMatchObject({
      startLine: 4,
      startColumn: 3
    });
    expect(sourceOf("x\n\n    let a;\n\n    let b;", "let b;")).toMatchObject({
      startLine: 5,
      startColumn: 5
    });
  });

  it("maps a selection over several blocks", () => {
    expect(sourceOf("# A\n\none\n\n- two\n- three\n", "one\ntwo")).toEqual({
      startLine: 3,
      startColumn: 1,
      endLine: 5,
      endColumn: 6,
      source: "one\n\n- two"
    });
  });

  it("keeps front matter out of the headings and maps its lines", () => {
    const markdown = "---\ntitle: Plan\n---\n\ntext\n";
    expect(new MarkdownDocument(markdown).nodes[0]).toMatchObject({tag: "pre"});
    expect(sourceOf(markdown, "Plan")).toMatchObject({startLine: 2, startColumn: 8});
  });

  it("gives every rendered character a source place that holds it", () => {
    const markdown =
      "Intro *em* ~~del~~ `code`\nsoft\n\n1. a\n2. b\n   - [x] c\n\n> q1\n> q2\n\n| h | i |\n| - | -: |\n| j | k |\n\nnote[^1]\n\n[^1]: foot\n";
    const doc = new MarkdownDocument(markdown);
    for (let i = 0; i < doc.text.length; i += 1) {
      const char = doc.text[i]!;
      if (/[a-z0-9]/.test(char)) {
        expect(doc.sourceRange({start: i, end: i + 1}).source, `${i} ${char}`).toMatch(
          char === "1" ? /1|\[/ : char
        );
      }
    }
  });
});

describe("markdown rendering", () => {
  it("shows raw HTML as text and never makes unsafe links", () => {
    const doc = new MarkdownDocument(
      "<script>alert(1)</script>\n\na <b onclick=x>b</b> [x](javascript:alert(1)) [y](https://a.b)"
    );
    const tags = new Set<string>();
    const hrefs: unknown[] = [];
    const visit = (nodes: RenderNode[]): void => {
      for (const node of nodes) {
        if ("text" in node) continue;
        tags.add(node.tag);
        if ("href" in node.attrs) hrefs.push(node.attrs.href);
        visit(node.children);
      }
    };
    visit(doc.nodes);
    expect([...tags].sort()).toEqual(["a", "code", "p", "pre", "span"]);
    expect(hrefs).toEqual(["https://a.b"]);
    expect(doc.text).toContain("<script>alert(1)</script>");
  });

  it("renders tight and loose lists, tables, and tasks", () => {
    expect(html(new MarkdownDocument("- a\n- b").nodes)).toBe("<ul><li>a</li><li>b</li></ul>");
    expect(html(new MarkdownDocument("- a\n\n- b").nodes)).toBe(
      "<ul><li><p>a</p></li><li><p>b</p></li></ul>"
    );
    expect(html(new MarkdownDocument("- [x] a").nodes)).toBe(
      "<ul><li><input></input>a</li></ul>"
    );
    expect(html(new MarkdownDocument("|a|\n|-|\n|b|").nodes)).toBe(
      "<table><thead><tr><th>a</th></tr></thead><tbody><tr><td>b</td></tr></tbody></table>"
    );
  });

  it("trims a selection, and drops one that holds only white space", () => {
    const doc = new MarkdownDocument("one\n\ntwo");
    expect(doc.trimRange({start: 0, end: 4})).toEqual({start: 0, end: 3});
    expect(doc.trimRange({start: 3, end: 4})).toBeNull();
  });

  it("knows Markdown files, counts lines, and rejects other bytes", () => {
    expect(["a.md", "B.MARKDOWN", "a.mdx", "md"].map((name) => isMarkdownFile(name))).toEqual([
      true, true, false, false
    ]);
    expect(new MarkdownDocument("a\nb\n").lineCount).toBe(2);
    expect(decodeMarkdown(new TextEncoder().encode("a\r\nb\rc").buffer as ArrayBuffer)).toBe(
      "a\nb\nc"
    );
    expect(() => decodeMarkdown(new Uint8Array([0xff, 0xfe, 0x00]).buffer)).toThrow();
  });
});
