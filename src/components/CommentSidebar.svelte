<script lang="ts">
  import {areaFromPixel} from "../lib/coordinates";
  import type {SourceRange} from "../lib/markdown";
  import type {AnyComment, LoadedItem} from "../lib/types";

  interface Props {
    item: LoadedItem | null;
    selectedCommentId: string | null;
    showBaseFolder: boolean;
    baseFolder: string;
    onBaseFolderChange: (value: string) => void;
    onSelectComment: (commentId: string) => void;
    onEditComment: (commentId: string) => void;
    onDeleteComment: (commentId: string) => void;
  }

  let {
    item,
    selectedCommentId,
    showBaseFolder,
    baseFolder,
    onBaseFolderChange,
    onSelectComment,
    onEditComment,
    onDeleteComment
  }: Props = $props();

  let listEl: HTMLUListElement | undefined = $state();

  let image = $derived(item && "bitmap" in item ? item : null);
  let parsed = $derived(item && "parsed" in item ? item.parsed : null);

  let sortedComments = $derived(
    item ? [...(item.comments as AnyComment[])].sort((a, b) => a.number - b.number) : []
  );

  function linesOf({startLine, endLine}: SourceRange): string {
    return startLine === endLine ? `line ${startLine}` : `lines ${startLine}–${endLine}`;
  }

  // Scroll the highlighted comment into view when a pin is selected on the canvas
  $effect(() => {
    const sel = selectedCommentId;
    if (!sel || !listEl) {
      return;
    }
    const item = listEl.querySelector(`[data-comment-id="${CSS.escape(sel)}"]`);
    if (item) {
      const reducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      item.scrollIntoView({
        block: "nearest",
        behavior: reducedMotion ? "auto" : "smooth"
      });
    }
  });
</script>

<aside class="sidebar" aria-label="Comments and export path">
  {#if showBaseFolder}
    <section class="disk-section" aria-label="Folder on disk">
      <label for="base-folder-input" class="field-label">Folder on disk</label>
      <input
        id="base-folder-input"
        type="text"
        class="text-input mono"
        value={baseFolder}
        placeholder="/path/to/project"
        oninput={(e) => onBaseFolderChange(e.currentTarget.value)}
      />
      <p class="field-help">Optional base folder used for <code>absolutePath</code> in exports.</p>
    </section>
  {/if}

  <div class="comments-header">
    <h2>Comments</h2>
    <span class="count mono">{sortedComments.length}</span>
  </div>

  <div class="comments-body">
    {#if !item}
      <p class="empty">Open a file to add comments.</p>
    {:else if sortedComments.length === 0}
      <p class="empty">
        {parsed
          ? "Select text in the document, then press Comment or the C key."
          : "Click any pixel on the image to drop a numbered pin."}
      </p>
    {:else}
      <ul class="comment-list" bind:this={listEl} role="list">
        {#each sortedComments as comment (comment.id)}
          <li
            class={comment.id === selectedCommentId ? "comment-card selected" : "comment-card"}
            data-comment-id={comment.id}
          >
            <button
              type="button"
              class="comment-select"
              aria-pressed={comment.id === selectedCommentId}
              onclick={() => onSelectComment(comment.id)}
            >
              <div class="comment-top">
                <span class="pin-num mono">#{comment.number}</span>
                {#if "start" in comment && parsed}
                  <span class="coords">{linesOf(parsed.sourceRange(comment))}</span>
                {:else if "x" in comment && image}
                <span class="coords mono">({comment.x}, {comment.y})</span>
                <span class="area">
                  {areaFromPixel(
                    {x: comment.x, y: comment.y},
                    {width: image.width, height: image.height}
                  )}
                </span>
                {/if}
              </div>
              {#if "start" in comment && parsed}
                <p class="quote">{parsed.quote(comment)}</p>
              {:else if "x" in comment}
              <div class="color-row mono">
                {#if comment.color}
                  <span
                    class="swatch"
                    style={`background:${comment.color}`}
                    aria-hidden="true"
                  ></span>
                  <span>{comment.color}</span>
                {:else}
                  <span>transparent</span>
                {/if}
              </div>
              {/if}
              <p class="comment-text">{comment.text}</p>
            </button>
            <div class="comment-actions">
              <button
                type="button"
                class="action-link"
                aria-label={`Edit comment ${comment.number}`}
                onclick={() => onEditComment(comment.id)}
              >
                Edit
              </button>
              <button
                type="button"
                class="action-link danger"
                aria-label={`Delete comment ${comment.number}`}
                onclick={() => onDeleteComment(comment.id)}
              >
                Delete
              </button>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </div>

  <footer class="sidebar-footer">
    <span>
      {parsed
        ? "Select text to comment · Click a highlight to edit its comment"
        : "Arrow keys nudge selected pin 1 px · Drag pin to move · Drag canvas to pan"}
    </span>
  </footer>
</aside>

<style>
  .sidebar {
    width: 312px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    background: var(--bg-panel);
    border-left: 1px solid var(--border);
    min-height: 0;
  }

  .disk-section {
    padding: 10px 12px;
    border-bottom: 1px solid var(--border);
  }

  .field-label {
    display: block;
    font-size: 11.5px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
    margin-bottom: 5px;
  }

  .text-input {
    width: 100%;
    height: 30px;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg-chrome);
    color: var(--text);
    font-size: 12px;
  }

  .text-input:focus {
    outline: 2px solid var(--focus-ring);
    outline-offset: -1px;
    border-color: transparent;
  }

  .field-help {
    margin: 5px 0 0;
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .field-help code {
    font-family: var(--font-mono);
    font-size: 11px;
  }

  .comments-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 12px;
    border-bottom: 1px solid var(--border);
  }

  h2 {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
  }

  .count {
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .comments-body {
    flex: 1;
    overflow-y: auto;
    min-height: 0;
  }

  .empty {
    margin: 0;
    padding: 16px 12px;
    color: var(--text-muted);
    font-size: 12.5px;
  }

  .comment-list {
    list-style: none;
    margin: 0;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .comment-card {
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg-chrome);
    overflow: hidden;
  }

  .comment-card.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  .comment-select {
    width: 100%;
    border: 0;
    background: transparent;
    padding: 9px 10px 6px;
    text-align: left;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .comment-top {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .pin-num {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 22px;
    height: 18px;
    padding: 0 5px;
    border-radius: 9px;
    background: var(--accent);
    color: var(--accent-text);
    font-size: 11px;
    font-weight: 600;
  }

  .coords {
    font-size: 12px;
    font-weight: 500;
  }

  .area {
    font-size: 11.5px;
    color: var(--text-muted);
    margin-left: auto;
  }

  .color-row {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
    color: var(--text-muted);
  }

  .swatch {
    width: 9px;
    height: 9px;
    border-radius: 2px;
    border: 1px solid var(--border-strong);
  }

  .quote {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    overflow: hidden;
    margin: 2px 0;
    padding-left: 8px;
    border-left: 2px solid var(--border-strong);
    color: var(--text-muted);
    font-size: 12px;
    word-break: break-word;
  }

  .comment-text {
    margin: 2px 0 0;
    font-size: 12.5px;
    color: var(--text);
    white-space: pre-wrap;
    word-break: break-word;
  }

  .comment-actions {
    display: flex;
    justify-content: flex-end;
    gap: 10px;
    padding: 4px 10px 7px;
    border-top: 1px solid var(--border);
  }

  .action-link {
    border: 0;
    background: transparent;
    padding: 2px 4px;
    font-size: 11.5px;
    font-weight: 500;
    color: var(--text-muted);
    border-radius: 3px;
  }

  .action-link:hover {
    color: var(--text);
    background: var(--bg-hover);
  }

  .action-link.danger:hover {
    color: var(--danger);
    background: var(--danger-soft);
  }

  .sidebar-footer {
    padding: 8px 12px;
    border-top: 1px solid var(--border);
    font-size: 11px;
    color: var(--text-muted);
  }
</style>
