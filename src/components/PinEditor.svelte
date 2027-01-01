<script lang="ts">
  import {onMount} from "svelte";

  interface Props {
    pinNumber: number;
    x: number;
    y: number;
    color: string | null;
    text: string;
    isNew: boolean;
    anchorX: number;
    anchorY: number;
    stageWidth: number;
    stageHeight: number;
    onInput: (text: string) => void;
    onSave: (text: string) => void;
    onCancel: () => void;
    onDelete?: () => void;
  }

  let {
    pinNumber,
    x,
    y,
    color,
    text,
    isNew,
    anchorX,
    anchorY,
    stageWidth,
    stageHeight,
    onInput,
    onSave,
    onCancel,
    onDelete
  }: Props = $props();

  let textareaEl: HTMLTextAreaElement | undefined = $state();

  onMount(() => {
    textareaEl?.focus();
    textareaEl?.setSelectionRange(textareaEl.value.length, textareaEl.value.length);
  });

  const POPOVER_W = 280;
  const POPOVER_H = 166;
  const MARGIN = 12;
  const OFFSET = 22;

  let left = $derived.by(() => {
    const preferRight = anchorX + OFFSET;
    if (preferRight + POPOVER_W + MARGIN <= stageWidth) {
      return Math.max(MARGIN, preferRight);
    }
    const preferLeft = anchorX - OFFSET - POPOVER_W;
    return Math.max(MARGIN, Math.min(stageWidth - POPOVER_W - MARGIN, preferLeft));
  });

  let top = $derived.by(() => {
    const preferTop = anchorY - 24;
    return Math.max(MARGIN, Math.min(stageHeight - POPOVER_H - MARGIN, preferTop));
  });

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
      return;
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.stopPropagation();
      if (text.trim().length > 0) {
        onSave(text);
      } else if (isNew) {
        onCancel();
      }
    }
  }

  function handleSubmit(event: SubmitEvent): void {
    event.preventDefault();
    if (text.trim().length > 0) {
      onSave(text);
    } else if (isNew) {
      onCancel();
    }
  }
</script>

<div
  class="editor"
  style={`left: ${left}px; top: ${top}px;`}
  role="dialog"
  tabindex="-1"
  aria-label={`Comment for pin ${pinNumber}`}
  onpointerdown={(e) => e.stopPropagation()}
  onwheel={(e) => e.stopPropagation()}
>
  <form onsubmit={handleSubmit}>
    <div class="editor-header">
      <span class="pin-tag mono">#{pinNumber}</span>
      <span class="coords mono">({x}, {y})</span>
      {#if color}
        <span class="swatch" style={`background:${color}`} aria-hidden="true"></span>
        <span class="color-text mono">{color}</span>
      {:else}
        <span class="color-text mono">transparent</span>
      {/if}
    </div>

    <textarea
      bind:this={textareaEl}
      value={text}
      rows="3"
      placeholder="Describe what should change at this pixel…"
      aria-label="Comment text"
      oninput={(e) => onInput(e.currentTarget.value)}
      onkeydown={handleKeydown}
    ></textarea>

    <div class="editor-footer">
      <span class="hint">⌘/Ctrl+Enter save · Esc cancel</span>
      <div class="actions">
        {#if !isNew && onDelete}
          <button
            type="button"
            class="btn btn-danger small"
            onclick={onDelete}
          >
            Delete
          </button>
        {/if}
        <button type="button" class="btn small" onclick={onCancel}>Cancel</button>
        <button
          type="submit"
          class="btn btn-primary small"
          disabled={text.trim().length === 0}
        >
          Save
        </button>
      </div>
    </div>
  </form>
</div>

<style>
  .editor {
    position: absolute;
    width: 280px;
    background: var(--bg-panel);
    border: 1px solid var(--border-strong);
    border-radius: 6px;
    padding: 10px;
    z-index: 20;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.16);
  }

  .editor-header {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 8px;
    font-size: 11.5px;
  }

  .pin-tag {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 22px;
    height: 18px;
    padding: 0 5px;
    border-radius: 9px;
    background: var(--accent);
    color: var(--accent-text);
    font-weight: 600;
  }

  .coords {
    color: var(--text);
    font-weight: 500;
  }

  .swatch {
    width: 10px;
    height: 10px;
    border-radius: 2px;
    border: 1px solid var(--border-strong);
    flex-shrink: 0;
  }

  .color-text {
    color: var(--text-muted);
    font-size: 11px;
  }

  textarea {
    width: 100%;
    resize: vertical;
    min-height: 64px;
    padding: 7px 8px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg-chrome);
    color: var(--text);
    font-size: 12.5px;
    line-height: 1.4;
  }

  textarea:focus {
    outline: 2px solid var(--focus-ring);
    outline-offset: -1px;
    border-color: transparent;
  }

  .editor-footer {
    display: flex;
    flex-direction: column;
    gap: 7px;
    margin-top: 8px;
  }

  .hint {
    font-size: 11px;
    color: var(--text-muted);
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
  }

  .small {
    height: 26px;
    padding: 0 9px;
    font-size: 12px;
  }
</style>
