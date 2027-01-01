<script lang="ts">
  import {onMount, tick, untrack} from "svelte";
  import type {TextRange} from "../lib/markdown";
  import type {DraftData} from "../lib/pins";
  import type {AnyComment, LoadedDocument, TextComment} from "../lib/types";
  import MarkdownNodes from "./MarkdownNodes.svelte";
  import PinEditor from "./PinEditor.svelte";

  interface Props {
    document: LoadedDocument;
    selectedCommentId: string | null;
    editingComment: AnyComment | null;
    draft: DraftData | null;
    editorText: string;
    centerRequestCounter: number;
    onScroll: (documentId: string, scrollTop: number) => void;
    onStartDraft: (range: TextRange) => void;
    onEditorInput: (text: string) => void;
    onCommitDraft: (text: string) => void;
    onCancelDraft: () => void;
    onFlushEditor: () => void;
    onSelectComment: (commentId: string | null, opts?: {edit?: boolean}) => void;
    onUpdateCommentText: (commentId: string, text: string) => void;
    onCloseEditor: () => void;
    onDeleteComment: (commentId: string) => void;
  }

  let {
    document: doc,
    selectedCommentId,
    editingComment,
    draft,
    editorText,
    centerRequestCounter,
    onScroll,
    onStartDraft,
    onEditorInput,
    onCommitDraft,
    onCancelDraft,
    onFlushEditor,
    onSelectComment,
    onUpdateCommentText,
    onCloseEditor,
    onDeleteComment
  }: Props = $props();

  const MARKER_GAP = 22;
  const HIGHLIGHTS = ["pinpoint-comment", "pinpoint-selected"] as const;

  let stageEl: HTMLElement | undefined = $state();
  let pageEl: HTMLElement | undefined = $state();
  let articleEl: HTMLElement | undefined = $state();
  let pageWidth = $state(0);
  let pageHeight = $state(0);
  let isPointerDown = $state(false);
  let selection = $state<TextRange | null>(null);

  /** The text elements, in document order. Each holds one text node. */
  let spans: Array<{start: number; node: Text}> = [];

  interface Box {
    left: number;
    top: number;
    right: number;
    bottom: number;
  }

  let editor = $derived.by(() => {
    if (draft && "start" in draft) {
      return {id: null, number: draft.number, start: draft.start, end: draft.end};
    }
    return editingComment && "start" in editingComment ? editingComment : null;
  });

  function spanAt(offset: number): {start: number; node: Text} | undefined {
    let low = 0;
    let high = spans.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (spans[middle]!.start <= offset) low = middle;
      else high = middle - 1;
    }
    return spans[low];
  }

  function domRange({start, end}: TextRange): Range | null {
    const first = spanAt(start);
    const last = spanAt(end - 1);
    if (!first || !last) {
      return null;
    }
    const range = new Range();
    range.setStart(first.node, Math.min(start - first.start, first.node.length));
    range.setEnd(last.node, Math.min(end - last.start, last.node.length));
    return range;
  }

  /** The offsets of what the person selected, or null when it is not text of this document. */
  function textRange(range: Range): TextRange | null {
    if (range.collapsed || !articleEl || !range.intersectsNode(articleEl)) {
      return null;
    }
    let start = -1;
    let end = -1;
    for (const span of spans) {
      if (!range.intersectsNode(span.node)) {
        if (start >= 0) break;
        continue;
      }
      if (start < 0) {
        start = span.start + (range.startContainer === span.node ? range.startOffset : 0);
      }
      end =
        span.start + (range.endContainer === span.node ? range.endOffset : span.node.length);
    }
    return start < 0 ? null : doc.parsed.trimRange({start, end});
  }

  /** Where a passage is on the page: its whole box, and the place of its first line. */
  function boxOf(range: TextRange): Box | null {
    const rects = domRange(range)?.getClientRects();
    if (!rects || rects.length === 0 || !pageEl) {
      return null;
    }
    const origin = pageEl.getBoundingClientRect();
    const all = [...rects];
    return {
      left: all[0]!.left - origin.left,
      top: all[0]!.top - origin.top,
      right: all.at(-1)!.right - origin.left,
      bottom: Math.max(...all.map((rect) => rect.bottom)) - origin.top
    };
  }

  // The text is in the page before effects run, so positions can be measured in them.
  let isReady = $state(false);
  onMount(() => {
    spans = [...articleEl!.querySelectorAll<HTMLElement>("[data-start]")].flatMap((element) =>
      element.firstChild instanceof Text
        ? [{start: Number(element.dataset.start), node: element.firstChild}]
        : []
    );
    isReady = true;
    stageEl!.scrollTop = doc.scrollTop ?? 0;

    const readSelection = (): void => {
      const current = window.getSelection();
      selection = current && current.rangeCount > 0 ? textRange(current.getRangeAt(0)) : null;
    };
    window.document.addEventListener("selectionchange", readSelection);
    return () => {
      window.document.removeEventListener("selectionchange", readSelection);
      for (const name of HIGHLIGHTS) CSS.highlights?.delete(name);
    };
  });

  let markers = $derived.by(() => {
    void [pageWidth, pageHeight];
    if (!isReady) {
      return [];
    }
    const placed = doc.comments
      .map((comment) => ({comment, top: boxOf(comment)?.top ?? 0}))
      .sort((a, b) => a.top - b.top || a.comment.number - b.comment.number);
    let free = 0;
    return placed.map(({comment, top}) => {
      const place = Math.max(top, free);
      free = place + MARKER_GAP;
      return {comment, top: place};
    });
  });

  let editorBox = $derived.by(() => {
    void [pageWidth, pageHeight];
    return isReady && editor ? boxOf(editor) : null;
  });

  let buttonBox = $derived.by(() => {
    void [pageWidth, pageHeight];
    return isReady && selection && !isPointerDown && !editor ? boxOf(selection) : null;
  });

  $effect(() => {
    // Without this API the numbers in the margin still show where the comments are.
    if (!isReady || typeof Highlight === "undefined" || !CSS.highlights) {
      return;
    }
    const marked = new Highlight();
    const chosen = new Highlight();
    for (const comment of doc.comments) {
      const range = domRange(comment);
      if (range) (comment.id === selectedCommentId ? chosen : marked).add(range);
    }
    const draftRange = editor && editor.id === null ? domRange(editor) : null;
    if (draftRange) chosen.add(draftRange);
    chosen.priority = 1;
    CSS.highlights.set(HIGHLIGHTS[0], marked);
    CSS.highlights.set(HIGHLIGHTS[1], chosen);
  });

  // Runs for each request from the comment list, not when the comments change.
  let seenCenterRequest = untrack(() => centerRequestCounter);
  $effect(() => {
    if (centerRequestCounter === seenCenterRequest) {
      return;
    }
    seenCenterRequest = centerRequestCounter;
    const target = untrack(() => doc.comments.find((c) => c.id === selectedCommentId));
    const box = target && untrack(() => boxOf(target));
    if (box && stageEl) {
      const isStill = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      stageEl.scrollTo({
        top: box.top - stageEl.clientHeight / 3,
        behavior: isStill ? "auto" : "smooth"
      });
    }
  });

  function startDraft(): void {
    if (!selection) {
      return;
    }
    const range = selection;
    window.getSelection()?.removeAllRanges();
    selection = null;
    onStartDraft(range);
  }

  /** The shortest passage wins, so a comment inside another one stays reachable. */
  function commentAt(x: number, y: number): TextComment | null {
    return (
      doc.comments
        .filter((comment) =>
          [...(domRange(comment)?.getClientRects() ?? [])].some(
            (rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
          )
        )
        .sort((a, b) => a.end - a.start - (b.end - b.start))[0] ?? null
    );
  }

  function handleClick(event: MouseEvent): void {
    if (selection || (event.target as Element).closest("a")) {
      return;
    }
    const comment = commentAt(event.clientX, event.clientY);
    onSelectComment(comment?.id ?? null, {edit: comment !== null});
  }

  function handleKeydown(event: KeyboardEvent): void {
    const isTyping =
      event.target instanceof HTMLElement && /^(INPUT|TEXTAREA)$/.test(event.target.tagName);
    if (isTyping || event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    if (event.key.toLowerCase() === "c" && selection) {
      event.preventDefault();
      startDraft();
    }
  }

  async function endPointer(): Promise<void> {
    await tick();
    isPointerDown = false;
  }

  function placeOf(range: TextRange): string {
    const {startLine, endLine} = doc.parsed.sourceRange(range);
    return startLine === endLine ? `line ${startLine}` : `lines ${startLine}–${endLine}`;
  }
</script>

<svelte:window
  onkeydown={handleKeydown}
  onpointerup={() => void endPointer()}
  onpointercancel={() => void endPointer()}
/>

<main
  class="stage"
  bind:this={stageEl}
  aria-label="Document"
  onscroll={(event) => onScroll(doc.id, event.currentTarget.scrollTop)}
>
  <div
    class="page"
    bind:this={pageEl}
    bind:clientWidth={pageWidth}
    bind:clientHeight={pageHeight}
  >
    <!-- Every comment is also reachable through its number and the comment list. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
    <article
      bind:this={articleEl}
      onpointerdown={() => {
        isPointerDown = true;
        onFlushEditor();
      }}
      onclick={handleClick}
    >
      <MarkdownNodes nodes={doc.parsed.nodes} />
    </article>

    {#each markers as { comment, top } (comment.id)}
      <button
        type="button"
        class={comment.id === selectedCommentId ? "marker mono selected" : "marker mono"}
        style={`top: ${top}px`}
        aria-label={`Comment ${comment.number}, ${placeOf(comment)}`}
        onclick={() => onSelectComment(comment.id, {edit: true})}
      >
        {comment.number}
      </button>
    {/each}

    {#if buttonBox}
      <button
        type="button"
        class="btn btn-primary add"
        style={`left: ${Math.max(8, Math.min(buttonBox.right, pageWidth - 124))}px; top: ${buttonBox.bottom + 6}px`}
        title="Comment on the selected text (C)"
        onpointerdown={(event) => event.preventDefault()}
        onclick={startDraft}
      >
        Comment
      </button>
    {/if}

    {#if editor && editorBox}
      {#key editor.id ?? `${editor.start}-${editor.end}`}
        <PinEditor
          pinNumber={editor.number}
          placeholder="Describe what should change in this passage…"
          text={editorText}
          isNew={editor.id === null}
          anchorX={editorBox.left - 22}
          anchorY={editorBox.bottom + 32}
          stageWidth={pageWidth}
          stageHeight={pageHeight}
          onInput={onEditorInput}
          onSave={(text) => {
            if (editor.id === null) onCommitDraft(text);
            else onUpdateCommentText(editor.id, text);
          }}
          onCancel={() => {
            if (editor.id === null) onCancelDraft();
            else onCloseEditor();
          }}
          onDelete={() => {
            if (editor.id !== null) onDeleteComment(editor.id);
          }}
        >
          {#snippet target()}
            <span class="place">{placeOf(editor)}</span>
          {/snippet}
        </PinEditor>
      {/key}
    {/if}
  </div>
</main>

<style>
  .stage {
    position: relative;
    flex: 1;
    min-width: 0;
    overflow: auto;
    background: var(--bg-canvas);
  }

  /* The space at the end leaves room for the editor below the last line. */
  .page {
    position: relative;
    max-width: 800px;
    min-height: 100%;
    margin: 0 auto;
    padding: 40px 56px 240px;
    background: var(--bg-panel);
  }

  .marker {
    position: absolute;
    left: 14px;
    min-width: 24px;
    height: 20px;
    padding: 0 5px;
    border: 0;
    border-radius: 10px;
    background: var(--accent);
    color: var(--accent-text);
    font-size: 11px;
    font-weight: 600;
  }

  .marker.selected {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .add {
    position: absolute;
    z-index: 10;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.16);
  }

  .place {
    font-weight: 500;
  }

  article {
    font-size: 15px;
    line-height: 1.6;
    overflow-wrap: break-word;
  }

  article :global(:is(h1, h2, h3, h4, h5, h6)) {
    margin: 1.6em 0 0.5em;
    line-height: 1.25;
  }

  article :global(> :first-child) {
    margin-top: 0;
  }

  article :global(h1) {
    font-size: 26px;
  }

  article :global(h2) {
    font-size: 20px;
  }

  article :global(h3) {
    font-size: 17px;
  }

  article :global(:is(h4, h5, h6)) {
    font-size: 15px;
  }

  article :global(:is(p, ul, ol, blockquote, pre, table)) {
    margin: 0 0 1em;
  }

  article :global(:is(ul, ol)) {
    padding-left: 1.6em;
  }

  article :global(li > :is(ul, ol)) {
    margin-bottom: 0;
  }

  article :global(li.task) {
    list-style: none;
  }

  article :global(li.task > input) {
    margin: 0 0.5em 0 -1.4em;
  }

  article :global(a) {
    color: var(--accent);
  }

  article :global(.local-link) {
    text-decoration: underline dotted;
  }

  article :global(blockquote) {
    padding-left: 1em;
    border-left: 3px solid var(--border-strong);
    color: var(--text-muted);
  }

  article :global(:is(code, pre)) {
    font-family: var(--font-mono);
    font-size: 13px;
  }

  article :global(:not(pre) > code) {
    padding: 1px 4px;
    border-radius: 3px;
    background: var(--bg-subtle);
  }

  article :global(pre) {
    padding: 12px 14px;
    overflow-x: auto;
    border: 1px solid var(--border);
    border-radius: 5px;
    background: var(--bg-chrome);
    line-height: 1.5;
  }

  article :global(:is(.raw-html, .front-matter, .footnote)) {
    color: var(--text-muted);
  }

  article :global(.footnote > sup + p) {
    display: inline;
  }

  article :global(table) {
    display: block;
    overflow-x: auto;
    border-collapse: collapse;
  }

  article :global(:is(th, td)) {
    padding: 5px 10px;
    border: 1px solid var(--border);
    text-align: left;
    vertical-align: top;
  }

  article :global(hr) {
    margin: 2em 0;
    border: 0;
    border-top: 1px solid var(--border);
  }

  article :global(.image-name) {
    padding: 1px 6px;
    border: 1px dashed var(--border-strong);
    border-radius: 3px;
    color: var(--text-muted);
  }
</style>
