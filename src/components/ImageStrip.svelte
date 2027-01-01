<script lang="ts">
  import type {LoadedImage} from "../lib/types";

  interface Props {
    images: LoadedImage[];
    activeImageId: string | null;
    loading: {done: number; total: number | null} | null;
    duplicateFileNames: Set<string>;
    onSelect: (id: string) => void;
    onRemove: (id: string) => void;
  }

  let {images, activeImageId, loading, duplicateFileNames, onSelect, onRemove}: Props =
    $props();
</script>

<aside class="strip" aria-label="Opened images">
  <div class="strip-header">
    <h2>Images</h2>
    <span class="count mono">{images.length}</span>
  </div>

  {#if loading}
    <p class="empty" role="status">
      Loading{loading.total === null ? "" : ` ${loading.done} of ${loading.total}`}…
    </p>
  {:else if images.length === 0}
    <p class="empty">No images open.</p>
  {/if}
  {#if images.length > 0}
    <ul class="list" role="list">
      {#each images as img (img.id)}
        <li class={img.id === activeImageId ? "item active" : "item"}>
          <button
            type="button"
            class="item-btn"
            aria-current={img.id === activeImageId ? "true" : undefined}
            onclick={() => onSelect(img.id)}
            title={img.path}
          >
            <div class="thumb-wrap">
              {#if img.thumbnailUrl}
                <img src={img.thumbnailUrl} alt="" class="thumb" />
              {/if}
            </div>
            <div class="meta">
              <div class="name-row">
                <span class="name">{img.file}</span>
                <span
                  class={img.comments.length > 0 ? "badge mono has-comments" : "badge mono"}
                  aria-label={`${img.comments.length} ${img.comments.length === 1 ? "comment" : "comments"}`}
                >
                  {img.comments.length}
                </span>
              </div>
              {#if duplicateFileNames.has(img.file) || img.path !== img.file}
                <div class="sub mono">
                  {img.path !== img.file ? img.path : img.sha256.slice(0, 8)}
                </div>
              {/if}
              <div class="dims mono">
                {img.width}×{img.height}{#if img.isJpeg && img.orientation !== 1}
                  · EXIF {img.orientation}
                {/if}{#if img.source === "pasted"}
                  · pasted
                {/if}
              </div>
            </div>
          </button>
          <button
            type="button"
            class="remove-btn"
            aria-label={`Remove ${img.file}`}
            title={`Remove ${img.file}`}
            onclick={() => onRemove(img.id)}
          >
            ×
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</aside>

<style>
  .strip {
    width: 224px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    background: var(--bg-panel);
    border-right: 1px solid var(--border);
    min-height: 0;
  }

  .strip-header {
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

  .empty {
    margin: 0;
    padding: 16px 12px;
    color: var(--text-muted);
    font-size: 12.5px;
  }

  .list {
    list-style: none;
    margin: 0;
    padding: 8px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex: 1;
  }

  .item {
    position: relative;
    border-radius: 6px;
    border: 1px solid transparent;
    background: transparent;
  }

  .item.active {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  .item:not(.active):hover {
    background: var(--bg-subtle);
  }

  .item-btn {
    width: 100%;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 7px 26px 7px 7px;
    border: 0;
    background: transparent;
    text-align: left;
    border-radius: 5px;
  }

  .thumb-wrap {
    width: 48px;
    height: 40px;
    flex-shrink: 0;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: repeating-conic-gradient(var(--bg-subtle) 0% 25%, var(--bg-panel) 0% 50%)
      50% / 10px 10px;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }

  .thumb {
    max-width: 100%;
    max-height: 100%;
    display: block;
    object-fit: contain;
  }

  .meta {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .name-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .name {
    font-size: 12.5px;
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sub {
    font-size: 11px;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dims {
    font-size: 11px;
    color: var(--text-muted);
  }

  .badge {
    flex-shrink: 0;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: 9px;
    font-size: 11px;
    line-height: 18px;
    text-align: center;
    background: var(--bg-subtle);
    color: var(--text-muted);
  }

  .badge.has-comments {
    background: var(--accent);
    color: var(--accent-text);
  }

  .remove-btn {
    position: absolute;
    top: 4px;
    right: 4px;
    width: 20px;
    height: 20px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--text-muted);
    font-size: 14px;
    line-height: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    opacity: 0;
  }

  .item:hover .remove-btn,
  .item:focus-within .remove-btn,
  .remove-btn:focus-visible {
    opacity: 1;
  }

  .remove-btn:hover {
    background: var(--bg-hover);
    color: var(--text);
  }
</style>
