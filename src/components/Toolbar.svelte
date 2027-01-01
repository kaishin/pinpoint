<script lang="ts">
  interface Props {
    hasImages: boolean;
    hasActiveImage: boolean;
    zoomLabel: string;
    isExportingBundle: boolean;
    isSession: boolean;
    isSending: boolean;
    onSendToAgent: () => void;
    onOpenImages: () => void;
    onOpenFolder: () => void;
    onZoomIn: () => void;
    onZoomOut: () => void;
    onZoomFit: () => void;
    onZoomActual: () => void;
    onCopyForAgent: () => void;
    onDownloadJson: () => void;
    onDownloadBundle: () => void;
    onRequestClearAll: () => void;
  }

  let {
    hasImages,
    hasActiveImage,
    zoomLabel,
    isExportingBundle,
    isSession,
    isSending,
    onSendToAgent,
    onOpenImages,
    onOpenFolder,
    onZoomIn,
    onZoomOut,
    onZoomFit,
    onZoomActual,
    onCopyForAgent,
    onDownloadJson,
    onDownloadBundle,
    onRequestClearAll
  }: Props = $props();
</script>

<header class="toolbar" aria-label="Workspace controls">
  <div class="group left">
    <div class="brand" aria-label="Pinpoint">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="4.5" stroke="currentColor" stroke-width="1.5" />
        <line x1="8" y1="0.5" x2="8" y2="3" stroke="currentColor" stroke-width="1.5" />
        <line x1="8" y1="13" x2="8" y2="15.5" stroke="currentColor" stroke-width="1.5" />
        <line x1="0.5" y1="8" x2="3" y2="8" stroke="currentColor" stroke-width="1.5" />
        <line x1="13" y1="8" x2="15.5" y2="8" stroke="currentColor" stroke-width="1.5" />
      </svg>
      <span>Pinpoint</span>
    </div>
    <span class="divider" aria-hidden="true"></span>
    <button type="button" class="btn" onclick={onOpenImages}>Open images</button>
    <button type="button" class="btn" onclick={onOpenFolder}>Open folder</button>
  </div>

  <div class="group center" role="group" aria-label="Zoom controls">
    {#if hasActiveImage}
      <button
        type="button"
        class="btn btn-icon"
        onclick={onZoomOut}
        aria-label="Zoom out"
        title="Zoom out (-)"
      >
        −
      </button>
      <span class="zoom-readout mono" aria-label="Current zoom">{zoomLabel}</span>
      <button
        type="button"
        class="btn btn-icon"
        onclick={onZoomIn}
        aria-label="Zoom in"
        title="Zoom in (+)"
      >
        +
      </button>
      <button type="button" class="btn" onclick={onZoomFit} title="Fit to window (0)">
        Fit
      </button>
      <button type="button" class="btn" onclick={onZoomActual} title="Actual pixels (1)">
        100%
      </button>
    {/if}
  </div>

  <div class="group right">
    {#if isSession}
      <button
        type="button"
        class="btn btn-primary"
        disabled={!hasImages || isSending}
        onclick={onSendToAgent}
      >
        {isSending ? "Sending…" : "Send to agent"}
      </button>
    {:else}
      <button
        type="button"
        class="btn btn-primary"
        disabled={!hasImages}
        onclick={onCopyForAgent}
      >
        Copy for agent
      </button>
    {/if}
    <button
      type="button"
      class="btn"
      disabled={!hasImages}
      onclick={onDownloadJson}
      title="Download annotations.json"
    >
      JSON
    </button>
    <button
      type="button"
      class="btn"
      disabled={!hasImages || isExportingBundle}
      onclick={onDownloadBundle}
      title="Download zip with JSON, Markdown, originals, marked copies, and pixel crops"
    >
      {isExportingBundle ? "Bundling…" : "Bundle"}
    </button>
    <span class="divider" aria-hidden="true"></span>
    <button
      type="button"
      class="btn btn-danger"
      disabled={!hasImages}
      onclick={onRequestClearAll}
    >
      Clear all
    </button>
  </div>
</header>

<style>
  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    height: 46px;
    padding: 0 12px;
    background: var(--bg-chrome);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }

  .group {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .brand {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-weight: 600;
    font-size: 13.5px;
    letter-spacing: -0.01em;
    color: var(--text);
    padding-right: 4px;
  }

  .brand svg {
    color: var(--accent);
  }

  .divider {
    width: 1px;
    height: 18px;
    background: var(--border);
    margin: 0 2px;
  }

  .zoom-readout {
    min-width: 50px;
    text-align: center;
    font-size: 12px;
    color: var(--text-muted);
  }
</style>
