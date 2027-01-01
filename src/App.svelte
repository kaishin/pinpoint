<script lang="ts">
  import {onMount} from "svelte";
  import CanvasStage from "./components/CanvasStage.svelte";
  import CommentSidebar from "./components/CommentSidebar.svelte";
  import ConfirmDialog from "./components/ConfirmDialog.svelte";
  import DocumentStage from "./components/DocumentStage.svelte";
  import ImageStrip from "./components/ImageStrip.svelte";
  import Toolbar from "./components/Toolbar.svelte";
  import {
    filesFromClipboard,
    filesFromDataTransfer,
    filesFromFileList
  } from "./lib/image-loader";
  import {store} from "./lib/store.svelte";

  let fileInputEl: HTMLInputElement | undefined = $state();
  let folderInputEl: HTMLInputElement | undefined = $state();
  let canvasStageRef: CanvasStage | undefined = $state();

  let zoomLabel = $state("100%");
  let spacePressed = $state(false);
  let isDragOver = $state(false);
  let dragDepth = 0;

  let imageComment = $derived(
    store.editingComment && "x" in store.editingComment ? store.editingComment : null
  );
  let imageDraft = $derived(store.draftPin && "x" in store.draftPin ? store.draftPin : null);
  let showClearConfirm = $state(false);

  onMount(() => {
    void store.hydrate();
    const handleVisibility = (): void => {
      if (document.visibilityState === "hidden") {
        store.flushEditorOnUnload();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  });

  // Keeps the agent's copy current while the person works.
  $effect(() => {
    if (!store.isSession || !store.isHydrated || store.isSending || store.isSent) {
      return;
    }
    store.sessionSnapshot();
    const timer = setTimeout(() => void store.saveSessionSnapshot(), 400);
    return () => clearTimeout(timer);
  });

  function handlePageClose(): void {
    store.flushEditorOnUnload();
  }

  function handlePageHide(): void {
    handlePageClose();
    if (store.isSession && store.isHydrated && !store.isSent) {
      void store.saveSessionSnapshot({keepalive: true});
    }
  }

  function isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) {
      return false;
    }
    const tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (showClearConfirm) {
      return;
    }

    if (event.code === "Space" && store.activeImage && !isEditableTarget(event.target)) {
      event.preventDefault();
      spacePressed = true;
      return;
    }

    // Undo delete with Cmd/Ctrl + Z when not typing in an input
    if (
      (event.metaKey || event.ctrlKey) &&
      event.key.toLowerCase() === "z" &&
      !event.shiftKey &&
      !isEditableTarget(event.target)
    ) {
      if (store.undoLastDelete()) {
        event.preventDefault();
      }
      return;
    }

    if (isEditableTarget(event.target)) {
      return;
    }

    if (event.key === "Escape") {
      if (store.draftPin) {
        store.cancelDraftPin();
      } else if (store.editingCommentId) {
        store.closeEditor();
      } else if (store.selectedCommentId) {
        store.selectComment(null);
      }
      return;
    }

    if (
      store.activeDocument &&
      store.selectedCommentId &&
      !store.editingCommentId &&
      (event.key === "Delete" || event.key === "Backspace")
    ) {
      event.preventDefault();
      store.deleteComment(store.selectedCommentId);
      return;
    }

    if (store.activeImage && store.selectedCommentId && !store.editingCommentId) {
      const step = event.shiftKey ? 10 : 1;
      if (event.key === "ArrowUp") {
        event.preventDefault();
        store.nudgeSelectedComment(0, -step);
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        store.nudgeSelectedComment(0, step);
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        store.nudgeSelectedComment(-step, 0);
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        store.nudgeSelectedComment(step, 0);
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        store.deleteComment(store.selectedCommentId);
        return;
      }
    }

    if (!store.activeImage) {
      return;
    }

    if (event.key === "0") {
      event.preventDefault();
      canvasStageRef?.zoomToFit();
    } else if (event.key === "1") {
      event.preventDefault();
      canvasStageRef?.zoomToActual();
    } else if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      canvasStageRef?.zoomByFactor(1.25);
    } else if (event.key === "-") {
      event.preventDefault();
      canvasStageRef?.zoomByFactor(0.8);
    }
  }

  function handleKeyup(event: KeyboardEvent): void {
    if (event.code === "Space") {
      spacePressed = false;
    }
  }

  function handleWindowBlur(): void {
    spacePressed = false;
  }

  function handleDragEnter(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes("Files")) {
      return;
    }
    event.preventDefault();
    dragDepth += 1;
    isDragOver = true;
  }

  function handleDragOver(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes("Files")) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function handleDragLeave(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes("Files")) {
      return;
    }
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      isDragOver = false;
    }
  }

  async function handleDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    dragDepth = 0;
    isDragOver = false;
    if (!event.dataTransfer) {
      return;
    }
    const incoming = await filesFromDataTransfer(event.dataTransfer);
    await store.addIncomingFiles(incoming);
  }

  async function handlePaste(event: ClipboardEvent): Promise<void> {
    const incoming = filesFromClipboard(event.clipboardData);
    if (incoming.length === 0) {
      return;
    }
    event.preventDefault();
    await store.addIncomingFiles(incoming);
  }

  async function handleFileInputChange(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      const incoming = filesFromFileList(input.files);
      await store.addIncomingFiles(incoming);
    }
    input.value = "";
  }
</script>

<svelte:window
  onkeydown={handleKeydown}
  onkeyup={handleKeyup}
  onblur={handleWindowBlur}
  onbeforeunload={handlePageClose}
  onpagehide={handlePageHide}
  ondragenter={handleDragEnter}
  ondragover={handleDragOver}
  ondragleave={handleDragLeave}
  ondrop={handleDrop}
  onpaste={handlePaste}
/>

<div class="app-shell">
  <Toolbar
    hasFiles={store.items.length > 0}
    hasActiveImage={store.activeImage !== null}
    {zoomLabel}
    isExportingBundle={store.isExportingBundle}
    isSession={store.isSession}
    isSending={store.isSending}
    onSendToAgent={() => void store.sendToAgent()}
    onOpenFiles={() => fileInputEl?.click()}
    onOpenFolder={() => folderInputEl?.click()}
    onZoomIn={() => canvasStageRef?.zoomByFactor(1.25)}
    onZoomOut={() => canvasStageRef?.zoomByFactor(0.8)}
    onZoomFit={() => canvasStageRef?.zoomToFit()}
    onZoomActual={() => canvasStageRef?.zoomToActual()}
    onCopyForAgent={() => void store.copyForAgent()}
    onDownloadJson={() => store.downloadJson()}
    onDownloadBundle={() => void store.downloadBundle()}
    onRequestClearAll={() => {
      store.flushEditor();
      showClearConfirm = true;
    }}
  />

  {#if store.errors.length > 0}
    <div class="error-stack" role="alert">
      {#each store.errors as err (err.id)}
        <div class="error-banner">
          <span>{err.message}</span>
          <button
            type="button"
            class="banner-close"
            aria-label="Dismiss error"
            onclick={() => store.dismissError(err.id)}
          >
            ×
          </button>
        </div>
      {/each}
    </div>
  {/if}

  <div class="workspace">
    <ImageStrip
      items={store.items}
      activeImageId={store.activeImageId}
      loading={store.sessionLoading}
      duplicateFileNames={store.duplicateFileNames}
      onSelect={(id) => store.selectImage(id)}
      onRemove={(id) => store.removeItem(id)}
    />

    {#if store.activeDocument}
      {#key store.activeDocument.id}
        <DocumentStage
          document={store.activeDocument}
          selectedCommentId={store.selectedCommentId}
          editingComment={store.editingComment}
          draft={store.draftPin}
          editorText={store.editorText}
          centerRequestCounter={store.centerRequestCounter}
          onScroll={(id, top) => store.updateScroll(id, top)}
          onStartDraft={(range) => store.startDraftComment(range)}
          onEditorInput={(text) => store.setEditorText(text)}
          onCommitDraft={(text) => store.commitDraftPin(text)}
          onCancelDraft={() => store.cancelDraftPin()}
          onFlushEditor={() => store.flushEditor()}
          onSelectComment={(id, opts) => store.selectComment(id, opts)}
          onUpdateCommentText={(id, text) => store.updateCommentText(id, text)}
          onCloseEditor={() => store.closeEditor()}
          onDeleteComment={(id) => store.deleteComment(id)}
        />
      {/key}
    {:else}
      <CanvasStage
        bind:this={canvasStageRef}
        image={store.activeImage}
        isLoading={store.sessionLoading !== null}
        selectedCommentId={store.selectedCommentId}
        editingComment={imageComment}
        draftPin={imageDraft}
        editorText={store.editorText}
        centerRequestCounter={store.centerRequestCounter}
        {spacePressed}
        onViewportChange={(imageId, vp) => store.updateViewport(imageId, vp)}
        onZoomChange={(label) => {
          zoomLabel = label;
        }}
        onStartDraftPin={(x, y) => store.startDraftPin(x, y)}
        onEditorInput={(text) => store.setEditorText(text)}
        onCommitDraftPin={(text) => store.commitDraftPin(text)}
        onCancelDraftPin={() => store.cancelDraftPin()}
        onFlushEditor={() => store.flushEditor()}
        onSelectComment={(id, opts) => store.selectComment(id, opts)}
        onUpdateCommentText={(id, text) => store.updateCommentText(id, text)}
        onCloseEditor={() => store.closeEditor()}
        onMoveComment={(id, x, y, persistNow) => store.moveComment(id, x, y, persistNow)}
        onDeleteComment={(id) => store.deleteComment(id)}
        onOpenImages={() => fileInputEl?.click()}
      />
    {/if}

    <CommentSidebar
      item={store.activeItem}
      selectedCommentId={store.selectedCommentId}
      showBaseFolder={!store.isSession}
      baseFolder={store.baseFolder}
      onBaseFolderChange={(val) => store.setBaseFolder(val)}
      onSelectComment={(id) => store.selectComment(id, {center: true})}
      onEditComment={(id) => store.openEditorForComment(id)}
      onDeleteComment={(id) => store.deleteComment(id)}
    />
  </div>

  {#if store.isSent}
    <div class="sent" role="status">
      <h1>Sent to your agent</h1>
      <p>
        {store.totalCommentCount}
        {store.totalCommentCount === 1 ? "comment" : "comments"}. You can close this page.
      </p>
    </div>
  {/if}

  {#if isDragOver}
    <div class="drop-overlay" aria-hidden="true">
      <div class="drop-box">Drop images, Markdown files, or folders to open</div>
    </div>
  {/if}

  {#if store.toast}
    <div class="toast" role="status">
      <span>{store.toast.message}</span>
      {#if store.toast.canUndo}
        <button type="button" class="toast-undo" onclick={() => store.undoLastDelete()}>
          Undo
        </button>
      {/if}
      <button
        type="button"
        class="toast-close"
        aria-label="Dismiss notification"
        onclick={() => store.dismissToast()}
      >
        ×
      </button>
    </div>
  {/if}

  <ConfirmDialog
    open={showClearConfirm}
    title="Clear all files and comments?"
    message="This removes all opened files and saved annotations from this browser. This cannot be undone."
    confirmLabel="Clear all"
    onCancel={() => {
      showClearConfirm = false;
    }}
    onConfirm={() => {
      showClearConfirm = false;
      void store.clearAll();
    }}
  />

  <input
    bind:this={fileInputEl}
    type="file"
    accept="image/*,.md,.markdown,.mdown,.mkd,text/markdown"
    multiple
    hidden
    onchange={handleFileInputChange}
  />

  <input
    bind:this={folderInputEl}
    type="file"
    multiple
    webkitdirectory
    hidden
    onchange={handleFileInputChange}
  />

  <div class="sr-only" aria-live="polite" aria-atomic="true">
    {store.announcement}
  </div>
</div>

<style>
  .app-shell {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    overflow: hidden;
  }

  .workspace {
    display: flex;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }

  .error-stack {
    display: flex;
    flex-direction: column;
    border-bottom: 1px solid var(--danger);
    background: var(--danger-soft);
    flex-shrink: 0;
  }

  .error-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 7px 14px;
    font-size: 12.5px;
    color: var(--danger);
  }

  .error-banner + .error-banner {
    border-top: 1px solid var(--border);
  }

  .banner-close {
    border: 0;
    background: transparent;
    color: inherit;
    font-size: 16px;
    line-height: 1;
    padding: 2px 6px;
    border-radius: 3px;
  }

  .sent {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: grid;
    place-content: center;
    gap: 8px;
    text-align: center;
    background: var(--bg-chrome);
  }

  .sent h1,
  .sent p {
    margin: 0;
  }

  .drop-overlay {
    position: fixed;
    inset: 0;
    z-index: 50;
    background: rgba(15, 15, 17, 0.35);
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }

  .drop-box {
    padding: 20px 28px;
    border-radius: 8px;
    border: 2px dashed var(--accent);
    background: var(--bg-panel);
    color: var(--text);
    font-size: 15px;
    font-weight: 600;
  }

  .toast {
    position: fixed;
    bottom: 16px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 40;
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    border-radius: 6px;
    border: 1px solid var(--border-strong);
    background: var(--bg-panel);
    color: var(--text);
    font-size: 12.5px;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.16);
  }

  .toast-undo {
    border: 1px solid var(--accent);
    background: var(--accent-soft);
    color: var(--accent);
    border-radius: 4px;
    padding: 2px 8px;
    font-size: 12px;
    font-weight: 600;
  }

  .toast-close {
    border: 0;
    background: transparent;
    color: var(--text-muted);
    font-size: 15px;
    line-height: 1;
    padding: 0 3px;
  }
</style>
