import {decodeNamedCharacterReference} from "decode-named-character-reference";
import type {ListItem, Nodes, Parents, Root, RootContent} from "mdast";
import {fromMarkdown} from "mdast-util-from-markdown";
import {frontmatterFromMarkdown} from "mdast-util-frontmatter";
import {gfmFromMarkdown} from "mdast-util-gfm";
import {frontmatter} from "micromark-extension-frontmatter";
import {gfm} from "micromark-extension-gfm";

/** `start` is the offset of this text in the rendered text of the document. */
export interface RenderText {
  text: string;
  start: number;
}

export interface RenderElement {
  tag: string;
  attrs: Record<string, string | boolean>;
  children: RenderNode[];
}

export type RenderNode = RenderText | RenderElement;

/** Lines and columns start at 1. The end is the position just after the last character. */
export interface SourceRange {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  source: string;
}

export interface TextRange {
  start: number;
  end: number;
}

const MARKDOWN_NAME = /\.(md|markdown|mdown|mkd)$/i;
const PUNCTUATION = /[!-/:-@[-`{-~]/;
const REFERENCE = /&(?:#(\d{1,7})|#[xX]([\da-fA-F]{1,6})|([\da-zA-Z]{1,31}));/y;
const SAFE_LINK = /^(https?:|mailto:)/i;

export function isMarkdownFile(name: string, type = ""): boolean {
  return MARKDOWN_NAME.test(name) || type === "text/markdown";
}

/** Throws when the bytes are not UTF-8 text. Line endings become "\n", which keeps line numbers. */
export function decodeMarkdown(data: ArrayBuffer): string {
  return new TextDecoder("utf-8", {fatal: true}).decode(data).replace(/\r\n?/g, "\n");
}

function decodeReference(match: RegExpExecArray): string | false {
  const code = match[1]
    ? Number.parseInt(match[1], 10)
    : match[2]
      ? Number.parseInt(match[2], 16)
      : null;
  if (code === null) {
    return decodeNamedCharacterReference(match[3]!);
  }
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "\uFFFD";
}

/**
 * A rendered document in which every rendered character knows its place in the source.
 * It is a class so that Svelte does not turn its large arrays into reactive proxies.
 */
export class MarkdownDocument {
  readonly source: string;
  readonly nodes: RenderNode[];
  /** All rendered text. Blocks are separated by line breaks that have no place in the source. */
  readonly text: string;
  readonly lineCount: number;

  private rendered = "";
  private readonly from: number[] = [];
  private readonly to: number[] = [];
  private readonly lineStarts: number[] = [0];
  private readonly definitions = new Map<string, string>();
  /** Source offset after the last mapped character, for nodes that have no position. */
  private cursor = 0;

  constructor(source: string) {
    this.source = source;
    for (let i = source.indexOf("\n"); i !== -1; i = source.indexOf("\n", i + 1)) {
      this.lineStarts.push(i + 1);
    }
    this.lineCount = this.lineStarts.length - (source.endsWith("\n") ? 1 : 0);
    const root: Root = fromMarkdown(source, {
      extensions: [gfm(), frontmatter(["yaml", "toml"])],
      mdastExtensions: [gfmFromMarkdown(), frontmatterFromMarkdown(["yaml", "toml"])]
    });
    this.collectDefinitions(root);
    this.nodes = this.renderAll(root.children);
    this.text = this.rendered;
  }

  /** Cuts white space from both ends. Null when nothing is left. */
  trimRange({start, end}: TextRange): TextRange | null {
    let first = Math.max(0, Math.min(start, end));
    let last = Math.min(this.text.length, Math.max(start, end));
    while (first < last && /\s/.test(this.text[first]!)) first += 1;
    while (last > first && /\s/.test(this.text[last - 1]!)) last -= 1;
    return first < last ? {start: first, end: last} : null;
  }

  quote({start, end}: TextRange): string {
    return this.text.slice(start, end);
  }

  sourceRange({start, end}: TextRange): SourceRange {
    let first = Infinity;
    let last = -1;
    for (let i = start; i < end; i += 1) {
      if (this.from[i]! >= 0) {
        first = Math.min(first, this.from[i]!);
        last = Math.max(last, this.to[i]!);
      }
    }
    if (last < 0) {
      first = 0;
      last = 0;
    }
    const startLine = this.lineAt(first);
    const endLine = this.lineAt(last);
    return {
      startLine: startLine + 1,
      startColumn: first - this.lineStarts[startLine]! + 1,
      endLine: endLine + 1,
      endColumn: last - this.lineStarts[endLine]! + 1,
      source: this.source.slice(first, last)
    };
  }

  private lineAt(offset: number): number {
    let low = 0;
    let high = this.lineStarts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (this.lineStarts[middle]! <= offset) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  private collectDefinitions(node: Nodes): void {
    if (node.type === "definition" && !this.definitions.has(node.identifier)) {
      this.definitions.set(node.identifier, node.url);
    }
    if ("children" in node) {
      for (const child of node.children) this.collectDefinitions(child);
    }
  }

  private map(from: number, to: number): void {
    this.from.push(from);
    this.to.push(to);
    this.cursor = to;
  }

  private leaf(text: string): RenderText {
    const start = this.rendered.length;
    this.rendered += text;
    return {text, start};
  }

  private separate(separator: string): void {
    if (this.rendered.length === 0 || /[\n\t]$/.test(this.rendered)) return;
    this.rendered += separator;
    this.from.push(-1);
    this.to.push(-1);
  }

  /** Text whose whole source is one unit, such as an image. */
  private unit(text: string, from: number, to: number): RenderText {
    for (let i = 0; i < text.length; i += 1) this.map(from, to);
    return this.leaf(text);
  }

  /** Follows the value through its source, over escapes, references, and quote markers. */
  private inline(value: string, from: number, to: number): RenderText {
    const {source} = this;
    let at = from;
    for (let i = 0; i < value.length; ) {
      const char = value[i]!;
      if (char === "\n") {
        const end = source.indexOf("\n", at);
        if (end !== -1 && end < to) {
          this.map(end, end + 1);
          at = end + 1;
          while (at < to && /[ \t>]/.test(source[at]!)) at += 1;
          i += 1;
          continue;
        }
      }
      if (source[at] === "\\" && source[at + 1] === char && PUNCTUATION.test(char)) {
        this.map(at, at + 2);
        at += 2;
        i += 1;
        continue;
      }
      if (source[at] === "&") {
        REFERENCE.lastIndex = at;
        const match = REFERENCE.exec(source);
        const decoded = match && decodeReference(match);
        if (match && decoded && value.startsWith(decoded, i)) {
          for (let k = 0; k < decoded.length; k += 1) this.map(at, at + match[0].length);
          at += match[0].length;
          i += decoded.length;
          continue;
        }
      }
      const next = source.indexOf(char, at);
      if (next === -1 || next >= to) {
        // Not found: the rest of the node is the most exact honest answer.
        this.map(Math.min(at, to), to);
      } else {
        this.map(next, next + 1);
        at = next + 1;
      }
      i += 1;
    }
    return this.leaf(value);
  }

  /** Inline code: escapes do not exist here, and one space at each end can disappear. */
  private inlineCode(value: string, from: number, to: number): RenderText {
    const {source} = this;
    let at = from;
    while (at < to && source[at] === "`") at += 1;
    const close = to - (at - from);
    if (/^[ \n]/.test(source.slice(at, close)) && /[ \n]$/.test(source.slice(at, close))) {
      if (value.length < close - at && value.trim().length > 0) at += 1;
    }
    for (const char of value.split("")) {
      const next = source.indexOf(char, at);
      if (next === -1 || next >= close) {
        this.map(Math.min(at, close), close);
        continue;
      }
      this.map(next, next + 1);
      at = next + 1;
      if (char === "\n") {
        while (at < close && /[ \t>]/.test(source[at]!)) at += 1;
      }
    }
    return this.leaf(value);
  }

  /** Blocks such as code: each line of the value is the end of one line in the source. */
  private lines(value: string, firstLine: number, firstColumn = 0): RenderText {
    value.split("\n").forEach((text, index, all) => {
      const line = Math.min(firstLine + index, this.lineStarts.length - 1);
      const start = this.lineStarts[line]!;
      const next = this.lineStarts[line + 1];
      const end = next === undefined ? this.source.length : next - 1;
      const content = this.source.slice(start, end);
      const found =
        index === 0 && firstColumn > 0
          ? firstColumn
          : content.endsWith(text)
            ? content.length - text.length
            : Math.max(0, content.indexOf(text));
      for (let k = 0; k < text.length; k += 1) {
        this.map(Math.min(start + found + k, end), Math.min(start + found + k + 1, end));
      }
      if (index < all.length - 1) this.map(end, Math.min(end + 1, this.source.length));
    });
    return this.leaf(value);
  }

  private renderAll(nodes: ReadonlyArray<Nodes>, parentEnd = this.source.length): RenderNode[] {
    return nodes.flatMap((node) => this.render(node, parentEnd));
  }

  private element(
    tag: string,
    children: RenderNode[] = [],
    attrs: Record<string, string | boolean> = {}
  ): RenderElement {
    return {tag, attrs, children};
  }

  private block(
    tag: string,
    children: RenderNode[],
    attrs: Record<string, string | boolean> = {}
  ): RenderElement {
    this.separate("\n");
    return this.element(tag, children, attrs);
  }

  private link(url: string, children: RenderNode[]): RenderElement {
    return SAFE_LINK.test(url)
      ? this.element("a", children, {
          href: url,
          title: url,
          target: "_blank",
          rel: "noreferrer noopener"
        })
      : this.element("span", children, {class: "local-link", title: url});
  }

  private listItem(node: ListItem, isLoose: boolean): RenderNode[] {
    const end = node.position?.end.offset ?? this.source.length;
    const children = node.children.flatMap((child) => {
      const rendered =
        child.type === "paragraph" && !isLoose
          ? this.renderAll(child.children, child.position?.end.offset ?? end)
          : this.render(child, end);
      this.separate("\n");
      return rendered;
    });
    if (typeof node.checked !== "boolean") return [this.block("li", children)];
    const box = this.element("input", [], {
      type: "checkbox",
      disabled: true,
      checked: node.checked
    });
    return [this.block("li", [box, ...children], {class: "task"})];
  }

  private render(node: Nodes, parentEnd: number): RenderNode[] {
    // Automatic e-mail links and the text around them come without a position.
    const from = node.position?.start.offset ?? this.cursor;
    const to = node.position?.end.offset ?? parentEnd;
    const line = (node.position?.start.line ?? this.lineAt(from) + 1) - 1;
    const inside = (parent: Parents): RenderNode[] => this.renderAll(parent.children, to);

    switch (node.type) {
      case "text":
        return [this.inline(node.value, from, to)];
      case "inlineCode":
        return [this.element("code", [this.inlineCode(node.value, from, to)])];
      case "break":
        this.separate("\n");
        return [this.element("br")];
      case "emphasis":
        return [this.element("em", inside(node))];
      case "strong":
        return [this.element("strong", inside(node))];
      case "delete":
        return [this.element("del", inside(node))];
      case "link":
        return [this.link(node.url, inside(node))];
      case "linkReference":
        return [this.link(this.definitions.get(node.identifier) ?? "", inside(node))];
      case "image":
      case "imageReference": {
        // Images are named, not loaded: the page makes no requests of its own.
        const url = node.type === "image" ? node.url : this.definitions.get(node.identifier);
        return [
          this.element("span", [this.unit(node.alt || url || "image", from, to)], {
            class: "image-name",
            title: url ?? ""
          })
        ];
      }
      case "footnoteReference":
        return [this.element("sup", [this.unit(`[${node.label ?? node.identifier}]`, from, to)])];
      case "footnoteDefinition": {
        const mark = this.element("sup", [
          this.unit(`[${node.label ?? node.identifier}]`, from, from + 1)
        ]);
        return [this.block("div", [mark, ...inside(node)], {class: "footnote"})];
      }
      case "html": {
        // Shown as written. It is never turned into live HTML.
        const column = from - this.lineStarts[line]!;
        const text = this.lines(node.value, line, column);
        const isBlock = node.position?.start.column === 1 || node.value.includes("\n");
        return [
          isBlock
            ? this.block("pre", [text], {class: "raw-html"})
            : this.element("code", [text], {class: "raw-html"})
        ];
      }
      case "code": {
        const isFenced = /^(`{3}|~{3})/.test(this.source.slice(from, from + 3));
        const text = this.lines(node.value, isFenced ? line + 1 : line);
        return [this.block("pre", [this.element("code", [text])])];
      }
      case "yaml":
        return [this.block("pre", [this.lines(node.value, line + 1)], {class: "front-matter"})];
      case "paragraph":
        return [this.block("p", inside(node))];
      case "heading":
        return [this.block(`h${node.depth}`, inside(node))];
      case "blockquote":
        return [this.block("blockquote", inside(node))];
      case "thematicBreak":
        return [this.element("hr")];
      case "list":
        return [
          this.block(
            node.ordered ? "ol" : "ul",
            node.children.flatMap((item) =>
              this.listItem(item, node.spread === true || node.children.some((i) => i.spread))
            ),
            node.ordered && node.start != null ? {start: String(node.start)} : {}
          )
        ];
      case "listItem":
        return this.listItem(node, node.spread === true);
      case "table": {
        const rows = node.children.map((row, rowIndex) => {
          const cells = row.children.map((cell, column) => {
            const align = node.align?.[column];
            const content = this.renderAll(cell.children, cell.position?.end.offset ?? to);
            this.separate("\t");
            return this.element(
              rowIndex === 0 ? "th" : "td",
              content,
              align ? {style: `text-align: ${align}`} : {}
            );
          });
          return this.block("tr", cells);
        });
        return [
          this.block("table", [
            this.element("thead", rows.slice(0, 1)),
            this.element("tbody", rows.slice(1))
          ])
        ];
      }
      case "definition":
        return [];
      default: {
        // TOML front matter is the only other node these extensions give.
        const other = node as RootContent & {value?: string};
        return typeof other.value === "string"
          ? [this.block("pre", [this.lines(other.value, line + 1)], {class: "front-matter"})]
          : [];
      }
    }
  }
}
