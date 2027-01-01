import {clampPixel} from "./coordinates";
import {
  flushEditorState,
  removePinComment,
  restorePinComment,
  type DraftPinData
} from "./pins";
import {
  buildExportData,
  cropPathForComment,
  markedBundlePath,
  originalBundlePath,
  renderMarkdown,
  serializeExportJson
} from "./export";
import {
  createThumbnailUrl,
  decodeBlobToBitmap,
  decodeIncomingFile,
  samplePixelColor,
  type IncomingFile
} from "./image-loader";
import {renderCropImagePng, renderMarkedImagePng} from "./render-exports";
import {
  currentSessionId,
  downloadSessionImages,
  listSessionImages,
  saveSession
} from "./session";
import {
  clearAllStored,
  clearPendingEditorSync,
  deleteStoredImage,
  loadAllStored,
  savePendingEditorSync,
  saveStoredImage,
  saveStoredMeta,
  takePendingEditorSync,
  useSessionStorage
} from "./storage";
import type {LoadedImage, PinComment, StoredImageRecord, Viewport} from "./types";
import {buildZip, type ZipEntry} from "./zip";

export type DraftPin = DraftPinData;

export interface NoticeItem {
  id: string;
  message: string;
}

interface DeletedCommentUndo {
  imageId: string;
  comment: PinComment;
}

export interface ToastState {
  id: number;
  message: string;
  canUndo: boolean;
}

function toStoredRecord(image: LoadedImage): StoredImageRecord {
  return {
    id: image.id,
    order: image.order,
    file: image.file,
    path: image.path,
    absolutePath: image.absolutePath,
    source: image.source ?? "file",
    sha256: image.sha256,
    type: image.type,
    bytes: image.bytes,
    width: image.width,
    height: image.height,
    isJpeg: image.isJpeg,
    orientation: image.orientation,
    rawWidth: image.rawWidth,
    rawHeight: image.rawHeight,
    nextPinNumber: image.nextPinNumber,
    comments: image.comments.map((c) => ({
      id: c.id,
      number: c.number,
      x: c.x,
      y: c.y,
      color: c.color,
      text: c.text,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt
    })),
    data: image.data,
    viewport: image.viewport
      ? {
          zoom: image.viewport.zoom,
          offsetX: image.viewport.offsetX,
          offsetY: image.viewport.offsetY
        }
      : undefined
  };
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export class PinpointStore {
  images = $state<LoadedImage[]>([]);
  activeImageId = $state<string | null>(null);
  selectedCommentId = $state<string | null>(null);
  editingCommentId = $state<string | null>(null);
  draftPin = $state<DraftPin | null>(null);
  editorText = $state<string>("");
  baseFolder = $state<string>("");
  errors = $state<NoticeItem[]>([]);
  toast = $state<ToastState | null>(null);
  isHydrated = $state<boolean>(false);
  isImporting = $state<boolean>(false);
  isExportingBundle = $state<boolean>(false);
  centerRequestCounter = $state<number>(0);
  announcement = $state<string>("");
  /** True when an agent opened these images and waits for the comments. */
  isSession = $state<boolean>(false);
  isSending = $state<boolean>(false);
  isSent = $state<boolean>(false);

  private nextImageSeq = 1;
  private toastSeq = 0;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private errorSeq = 0;
  private undoStack: DeletedCommentUndo[] = [];
  private sessionSaves: Promise<void> = Promise.resolve();
  private sessionSaveFailed = false;
  private sessionHadComments = false;
  /** Set while the images of the session are on their way. */
  sessionLoading = $state<{done: number; total: number | null} | null>(null);
  private viewportSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

  get activeImage(): LoadedImage | null {
    if (!this.activeImageId) {
      return null;
    }
    return this.images.find((img) => img.id === this.activeImageId) ?? null;
  }

  get selectedComment(): PinComment | null {
    const img = this.activeImage;
    if (!img || !this.selectedCommentId) {
      return null;
    }
    return img.comments.find((c) => c.id === this.selectedCommentId) ?? null;
  }

  get editingComment(): PinComment | null {
    const img = this.activeImage;
    if (!img || !this.editingCommentId) {
      return null;
    }
    return img.comments.find((c) => c.id === this.editingCommentId) ?? null;
  }

  get totalCommentCount(): number {
    let total = 0;
    for (const img of this.images) {
      total += img.comments.length;
    }
    return total;
  }

  get duplicateFileNames(): Set<string> {
    const counts = new Map<string, number>();
    for (const img of this.images) {
      counts.set(img.file, (counts.get(img.file) ?? 0) + 1);
    }
    const dups = new Set<string>();
    for (const [name, count] of counts) {
      if (count > 1) {
        dups.add(name);
      }
    }
    return dups;
  }

  async hydrate(): Promise<void> {
    const sessionId = currentSessionId();
    if (sessionId) {
      useSessionStorage(sessionId);
      this.isSession = true;
    }
    this.sessionLoading = sessionId ? {done: 0, total: null} : null;
    await this.restore();
    this.isHydrated = true;
    if (sessionId) {
      await this.openSessionImages();
    }
  }

  private async openSessionImages(): Promise<void> {
    const open = new Set(this.images.flatMap((img) => img.absolutePath ?? []));
    try {
      const images = await listSessionImages(open);
      const total = open.size + images.length;
      let failed = 0;
      this.sessionLoading = {done: open.size, total};
      // The person can already work on the first images, so this never moves the selection.
      for await (const item of downloadSessionImages(images)) {
        try {
          if (!item) {
            throw new Error("The image did not arrive");
          }
          const id = await this.addImage(item);
          if (!this.activeImageId) {
            this.selectImage(id);
          }
        } catch {
          failed += 1;
        }
        this.sessionLoading = {done: this.sessionLoading.done + 1, total};
      }
      this.persistMeta();
      if (failed > 0) {
        this.pushError(`${failed} of ${total} images did not load. Reload the page to try again.`);
      }
    } catch {
      this.pushError("Could not load the images of this session. Reload the page to try again.");
    } finally {
      this.sessionLoading = null;
    }
  }

  /** Everything the agent should see now, including text that is still being typed. */
  sessionSnapshot(): {json: string; markdown: string; count: number} {
    const typed = flushEditorState({
      images: this.images,
      draftPin: this.draftPin,
      editingImageId: this.activeImageId,
      editingCommentId: this.editingCommentId,
      editorText: this.editorText
    });
    const images = this.images.map((img) =>
      typed.comments && img.id === typed.imageId ? {...img, comments: typed.comments} : img
    );
    const data = buildExportData(images, {baseFolder: this.baseFolder});
    return {
      json: serializeExportJson(data),
      markdown: renderMarkdown(data),
      count: images.reduce((sum, img) => sum + img.comments.length, 0)
    };
  }

  /** Saves run one after another, so an older state can never replace a newer one. */
  saveSessionSnapshot(options: {done?: boolean; keepalive?: boolean} = {}): Promise<boolean> {
    const {count, ...snapshot} = this.sessionSnapshot();
    this.sessionHadComments ||= count > 0;
    // A page that was only opened must not replace the comments from another device.
    if (!this.sessionHadComments && !options.done) {
      return Promise.resolve(true);
    }
    const body = {...snapshot, done: options.done === true};
    const save = options.keepalive
      ? saveSession(body, true)
      : this.sessionSaves.then(() => saveSession(body));
    const result = save.then(
      () => {
        this.sessionSaveFailed = false;
        return true;
      },
      () => {
        if (!this.sessionSaveFailed || options.done) {
          this.pushError(
            "The comments did not reach your agent. They are still saved in this browser."
          );
        }
        this.sessionSaveFailed = true;
        return false;
      }
    );
    this.sessionSaves = result.then(() => undefined);
    return result;
  }

  async sendToAgent(): Promise<void> {
    if (this.isSending) {
      return;
    }
    this.flushEditor();
    this.isSending = true;
    this.isSent = await this.saveSessionSnapshot({done: true});
    this.isSending = false;
  }

  private async restore(): Promise<void> {
    try {
      const {images: stored, meta} = await loadAllStored();
      this.baseFolder = meta.baseFolder;
      this.nextImageSeq = Math.max(1, meta.nextImageSeq);

      const loaded: LoadedImage[] = [];
      for (const rec of stored) {
        try {
          if (!(rec.data instanceof ArrayBuffer)) {
            continue;
          }
          const blob = new Blob([rec.data], {type: rec.type});
          const bitmap = await decodeBlobToBitmap(blob, rec.file, rec.type);
          const thumbnailUrl = await createThumbnailUrl(bitmap);
          loaded.push({...rec, source: rec.source ?? "file", bitmap, thumbnailUrl});
          const seqMatch = /^img-(\d+)$/.exec(rec.id);
          if (seqMatch) {
            this.nextImageSeq = Math.max(
              this.nextImageSeq,
              Number.parseInt(seqMatch[1]!, 10) + 1
            );
          }
        } catch {
          this.pushError(`Could not restore "${rec.path}" from browser storage.`);
        }
      }

      // Apply any editor text captured synchronously before page close/reload
      const pending = takePendingEditorSync();
      if (pending && pending.editorText.trim().length > 0) {
        const alreadySavedDraft =
          pending.draftPin !== null &&
          loaded
            .find((i) => i.id === pending.draftPin!.imageId)
            ?.comments.some(
              (c) =>
                c.number === pending.draftPin!.number &&
                c.x === pending.draftPin!.x &&
                c.y === pending.draftPin!.y &&
                c.text === pending.editorText.replace(/\r\n?/g, "\n")
            );
        if (!alreadySavedDraft) {
          const flushed = flushEditorState({
            images: loaded,
            draftPin: pending.draftPin,
            editingImageId: pending.editingImageId,
            editingCommentId: pending.editingCommentId,
            editorText: pending.editorText
          });
          if (
            (flushed.action === "commit-draft" || flushed.action === "update-comment") &&
            flushed.imageId &&
            flushed.comments
          ) {
            const targetImg = loaded.find((i) => i.id === flushed.imageId);
            if (targetImg) {
              if (flushed.nextPinNumber !== undefined) {
                targetImg.nextPinNumber = flushed.nextPinNumber;
              }
              targetImg.comments = flushed.comments;
              this.persistImage(targetImg);
            }
          }
        }
      }

      this.images = loaded;

      if (meta.activeImageId && loaded.some((img) => img.id === meta.activeImageId)) {
        this.activeImageId = meta.activeImageId;
      } else {
        this.activeImageId = loaded[0]?.id ?? null;
      }
    } catch {
      this.pushError("Could not read saved session from IndexedDB.");
    }
  }

  private persistMeta(): void {
    void saveStoredMeta({
      key: "settings",
      baseFolder: this.baseFolder,
      activeImageId: this.activeImageId,
      nextImageSeq: this.nextImageSeq
    }).catch(() => {
      // Ignore transient storage write errors
    });
  }

  private persistImage(image: LoadedImage): void {
    void saveStoredImage(toStoredRecord(image))
      .then(() => {
        if (!this.draftPin && !this.editingCommentId) {
          clearPendingEditorSync();
        }
      })
      .catch(() => {
        this.pushError(`Could not save "${image.file}" to browser storage.`);
      });
  }

  pushError(message: string): void {
    this.errorSeq += 1;
    this.errors = [...this.errors, {id: `err-${this.errorSeq}`, message}];
    this.announce(message);
  }

  dismissError(id: string): void {
    this.errors = this.errors.filter((e) => e.id !== id);
  }

  showToast(message: string, canUndo = false): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
    }
    this.toastSeq += 1;
    this.toast = {id: this.toastSeq, message, canUndo};
    this.announce(message);
    this.toastTimer = setTimeout(() => {
      this.toast = null;
      this.toastTimer = null;
    }, canUndo ? 7000 : 3500);
  }

  dismissToast(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.toast = null;
  }

  private announce(message: string): void {
    this.announcement = "";
    queueMicrotask(() => {
      this.announcement = message;
    });
  }

  setBaseFolder(value: string): void {
    this.baseFolder = value;
    this.persistMeta();
  }

  private async addImage(item: IncomingFile): Promise<string> {
    const decoded = await decodeIncomingFile(item);
    const id = `img-${this.nextImageSeq}`;
    this.nextImageSeq += 1;
    const order =
      this.images.length > 0
        ? Math.max(...this.images.map((i) => i.order)) + 1
        : 0;

    const record: LoadedImage = {
      id,
      order,
      file: decoded.file,
      path: decoded.path,
      absolutePath: item.absolutePath,
      source: decoded.source,
      sha256: decoded.sha256,
      type: decoded.type,
      bytes: decoded.bytes,
      width: decoded.width,
      height: decoded.height,
      isJpeg: decoded.isJpeg,
      orientation: decoded.orientation,
      rawWidth: decoded.rawWidth,
      rawHeight: decoded.rawHeight,
      nextPinNumber: 1,
      comments: [],
      data: decoded.data,
      bitmap: decoded.bitmap,
      thumbnailUrl: decoded.thumbnailUrl
    };

    this.images = [...this.images, record];
    this.persistImage(record);
    return id;
  }

  async addIncomingFiles(incoming: ReadonlyArray<IncomingFile>): Promise<void> {
    if (incoming.length === 0) {
      return;
    }
    this.flushEditor();
    this.isImporting = true;
    let firstAddedId: string | null = null;
    let addedCount = 0;

    try {
      for (const item of incoming) {
        try {
          const id = await this.addImage(item);
          if (!firstAddedId) {
            firstAddedId = id;
          }
          addedCount += 1;
        } catch {
          this.pushError(
            `Could not decode "${item.path}". The browser cannot decode this file format.`
          );
        }
      }

      if (firstAddedId) {
        this.selectImage(firstAddedId);
        this.persistMeta();
        if (addedCount === 1) {
          const added = this.images.find((i) => i.id === firstAddedId);
          this.announce(`Opened ${added?.file ?? "image"}.`);
        } else {
          this.announce(`Opened ${addedCount} images.`);
        }
      }
    } finally {
      this.isImporting = false;
    }
  }

  setEditorText(value: string): void {
    this.editorText = value;
    if ((this.draftPin || this.editingCommentId) && value.trim().length > 0) {
      savePendingEditorSync({
        draftPin: this.draftPin ? {...this.draftPin} : null,
        editingImageId: this.activeImageId,
        editingCommentId: this.editingCommentId,
        editorText: value
      });
    } else {
      clearPendingEditorSync();
    }
  }

  /**
   * Synchronously snapshot active non-empty editor text before page unload so
   * reload/close never loses typed comments even if IndexedDB transactions
   * cannot finish before teardown.
   */
  flushEditorOnUnload(): void {
    if ((this.draftPin || this.editingCommentId) && this.editorText.trim().length > 0) {
      savePendingEditorSync({
        draftPin: this.draftPin ? {...this.draftPin} : null,
        editingImageId: this.activeImageId,
        editingCommentId: this.editingCommentId,
        editorText: this.editorText
      });
    } else {
      clearPendingEditorSync();
    }
  }

  /**
   * Auto-save active draft or edited comment if it has non-empty text, or drop
   * an empty draft. Called on any editor close except explicit Escape/Cancel.
   */
  flushEditor(): PinComment | null {
    if (!this.draftPin && !this.editingCommentId) {
      return null;
    }

    const result = flushEditorState({
      images: this.images,
      draftPin: this.draftPin,
      editingImageId: this.activeImageId,
      editingCommentId: this.editingCommentId,
      editorText: this.editorText
    });

    this.draftPin = null;
    this.editingCommentId = null;
    this.editorText = "";

    if (result.action === "commit-draft" && result.imageId && result.comment) {
      const img = this.images.find((i) => i.id === result.imageId);
      if (img && result.comments && result.nextPinNumber !== undefined) {
        img.nextPinNumber = result.nextPinNumber;
        img.comments = result.comments;
        this.selectedCommentId = result.comment.id;
        this.persistImage(img);
        this.announce(
          `Saved pin #${result.comment.number} at ${result.comment.x}, ${result.comment.y}.`
        );
      }
      return result.comment;
    }

    if (result.action === "update-comment" && result.imageId && result.comment) {
      const img = this.images.find((i) => i.id === result.imageId);
      if (img && result.comments) {
        img.comments = result.comments;
        this.persistImage(img);
        this.announce(`Updated pin #${result.comment.number}.`);
      }
      return result.comment;
    }

    return null;
  }

  selectImage(id: string): void {
    if (!this.images.some((img) => img.id === id)) {
      return;
    }
    this.flushEditor();
    this.selectedCommentId = null;
    this.activeImageId = id;
    this.persistMeta();
  }

  updateViewport(imageId: string, viewport: Viewport): void {
    const img = this.images.find((i) => i.id === imageId);
    if (!img) {
      return;
    }
    img.viewport = {...viewport};

    const existingTimer = this.viewportSaveTimers.get(imageId);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }
    const timer = setTimeout(() => {
      this.viewportSaveTimers.delete(imageId);
      const current = this.images.find((i) => i.id === imageId);
      if (current) {
        this.persistImage(current);
      }
    }, 300);
    this.viewportSaveTimers.set(imageId, timer);
  }

  startDraftPin(x: number, y: number): void {
    const img = this.activeImage;
    if (!img) {
      return;
    }
    this.flushEditor();
    const clamped = clampPixel({x, y}, {width: img.width, height: img.height});
    const color = samplePixelColor(img.bitmap, clamped.x, clamped.y);
    this.editingCommentId = null;
    this.selectedCommentId = null;
    this.editorText = "";
    this.draftPin = {
      imageId: img.id,
      number: img.nextPinNumber,
      x: clamped.x,
      y: clamped.y,
      color
    };
  }

  cancelDraftPin(): void {
    this.draftPin = null;
    this.editorText = "";
    clearPendingEditorSync();
  }

  commitDraftPin(text: string): PinComment | null {
    this.editorText = text;
    return this.flushEditor();
  }

  selectComment(
    commentId: string | null,
    options: {center?: boolean; edit?: boolean} = {}
  ): void {
    const switchingAway =
      this.draftPin !== null ||
      (this.editingCommentId !== null && this.editingCommentId !== commentId);
    if (switchingAway || !options.edit) {
      this.flushEditor();
    }

    this.selectedCommentId = commentId;
    if (options.edit && commentId) {
      const target = this.activeImage?.comments.find((c) => c.id === commentId);
      if (target) {
        this.editingCommentId = commentId;
        this.editorText = target.text;
      }
    }
    if (options.center && commentId) {
      this.centerRequestCounter += 1;
    }
  }

  openEditorForComment(commentId: string): void {
    if (this.editingCommentId === commentId && !this.draftPin) {
      return;
    }
    this.flushEditor();
    const target = this.activeImage?.comments.find((c) => c.id === commentId);
    if (!target) {
      return;
    }
    this.selectedCommentId = commentId;
    this.editingCommentId = commentId;
    this.editorText = target.text;
  }

  closeEditor(): void {
    this.editingCommentId = null;
    this.editorText = "";
    clearPendingEditorSync();
  }

  updateCommentText(commentId: string, text: string): void {
    if (this.editingCommentId === commentId) {
      this.editorText = text;
      this.flushEditor();
      return;
    }
    const img = this.activeImage;
    if (!img) {
      return;
    }
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      return;
    }
    const target = img.comments.find((c) => c.id === commentId);
    if (!target) {
      return;
    }
    target.text = text.replace(/\r\n?/g, "\n");
    target.updatedAt = new Date().toISOString();
    this.persistImage(img);
    this.announce(`Updated pin #${target.number}.`);
  }

  moveComment(commentId: string, x: number, y: number, persistNow = true): void {
    const img = this.activeImage;
    if (!img) {
      return;
    }
    const target = img.comments.find((c) => c.id === commentId);
    if (!target) {
      return;
    }
    const clamped = clampPixel({x, y}, {width: img.width, height: img.height});
    if (target.x === clamped.x && target.y === clamped.y && !persistNow) {
      return;
    }
    target.x = clamped.x;
    target.y = clamped.y;
    target.color = samplePixelColor(img.bitmap, clamped.x, clamped.y);
    target.updatedAt = new Date().toISOString();
    if (persistNow) {
      this.persistImage(img);
    }
  }

  nudgeSelectedComment(dx: number, dy: number): void {
    const img = this.activeImage;
    const comment = this.selectedComment;
    if (!img || !comment) {
      return;
    }
    const next = clampPixel(
      {x: comment.x + dx, y: comment.y + dy},
      {width: img.width, height: img.height}
    );
    if (next.x === comment.x && next.y === comment.y) {
      return;
    }
    this.moveComment(comment.id, next.x, next.y, true);
    this.announce(`Moved pin #${comment.number} to ${next.x}, ${next.y}.`);
  }

  deleteComment(commentId: string): void {
    if (
      this.draftPin !== null ||
      (this.editingCommentId !== null && this.editingCommentId !== commentId)
    ) {
      this.flushEditor();
    }
    const img = this.activeImage;
    if (!img) {
      return;
    }
    const {removed, comments} = removePinComment(img.comments, commentId);
    if (!removed) {
      return;
    }
    img.comments = comments;

    if (this.selectedCommentId === commentId) {
      this.selectedCommentId = null;
    }
    if (this.editingCommentId === commentId) {
      this.editingCommentId = null;
      this.editorText = "";
    }

    this.undoStack.push({imageId: img.id, comment: {...removed}});
    this.persistImage(img);
    this.showToast(`Deleted pin #${removed.number}`, true);
  }

  undoLastDelete(): boolean {
    const entry = this.undoStack.pop();
    if (!entry) {
      return false;
    }
    this.flushEditor();
    const img = this.images.find((i) => i.id === entry.imageId);
    if (!img) {
      return false;
    }
    img.comments = restorePinComment(img.comments, entry.comment);
    this.activeImageId = img.id;
    this.selectedCommentId = entry.comment.id;
    this.editingCommentId = null;
    this.draftPin = null;
    this.editorText = "";
    this.centerRequestCounter += 1;
    this.persistImage(img);
    this.persistMeta();
    this.showToast(`Restored pin #${entry.comment.number}`, false);
    return true;
  }

  removeImage(imageId: string): void {
    this.flushEditor();
    const idx = this.images.findIndex((i) => i.id === imageId);
    if (idx === -1) {
      return;
    }
    const removed = this.images[idx]!;
    removed.bitmap.close();
    if (removed.thumbnailUrl) {
      URL.revokeObjectURL(removed.thumbnailUrl);
    }

    this.undoStack = this.undoStack.filter((u) => u.imageId !== imageId);
    const remaining = this.images.filter((i) => i.id !== imageId);
    this.images = remaining;

    if (this.activeImageId === imageId) {
      const next = remaining[Math.min(idx, remaining.length - 1)] ?? null;
      this.activeImageId = next?.id ?? null;
      this.selectedCommentId = null;
      this.editingCommentId = null;
      this.draftPin = null;
    }

    void deleteStoredImage(imageId).catch(() => {});
    this.persistMeta();
    this.showToast(`Removed ${removed.file}`);
  }

  async clearAll(): Promise<void> {
    for (const img of this.images) {
      img.bitmap.close();
      if (img.thumbnailUrl) {
        URL.revokeObjectURL(img.thumbnailUrl);
      }
    }
    for (const timer of this.viewportSaveTimers.values()) {
      clearTimeout(timer);
    }
    this.viewportSaveTimers.clear();
    this.images = [];
    this.activeImageId = null;
    this.selectedCommentId = null;
    this.editingCommentId = null;
    this.draftPin = null;
    this.editorText = "";
    this.undoStack = [];
    this.nextImageSeq = 1;
    clearPendingEditorSync();

    await clearAllStored().catch(() => {});
    this.persistMeta();
    this.showToast("Cleared all images and comments");
  }

  getMarkdownForAgent(): string {
    this.flushEditor();
    const data = buildExportData(this.images, {
      baseFolder: this.baseFolder,
      includeCrops: false
    });
    return renderMarkdown(data);
  }

  getJsonExport(): string {
    this.flushEditor();
    const data = buildExportData(this.images, {
      baseFolder: this.baseFolder,
      includeCrops: false
    });
    return serializeExportJson(data);
  }

  async copyForAgent(): Promise<void> {
    this.flushEditor();
    if (this.images.length === 0) {
      return;
    }
    const markdown = this.getMarkdownForAgent();
    try {
      await navigator.clipboard.writeText(markdown);
      const count = this.totalCommentCount;
      const imgCount = this.images.length;
      this.showToast(
        `Copied Markdown (${imgCount} ${imgCount === 1 ? "image" : "images"}, ${count} ${count === 1 ? "comment" : "comments"})`
      );
    } catch {
      this.pushError("Clipboard write failed. Check browser clipboard permissions.");
    }
  }

  downloadJson(): void {
    this.flushEditor();
    if (this.images.length === 0) {
      return;
    }
    const json = this.getJsonExport();
    const blob = new Blob([json], {type: "application/json;charset=utf-8"});
    triggerDownload(blob, "annotations.json");
    this.showToast("Downloaded annotations.json");
  }

  async downloadBundle(): Promise<void> {
    this.flushEditor();
    if (this.images.length === 0 || this.isExportingBundle) {
      return;
    }
    this.isExportingBundle = true;
    try {
      const encoder = new TextEncoder();
      const data = buildExportData(this.images, {
        baseFolder: this.baseFolder,
        includeCrops: true
      });
      const jsonText = serializeExportJson(data);
      const mdText = renderMarkdown(data);

      const entries: ZipEntry[] = [
        {name: "annotations.json", data: encoder.encode(jsonText)},
        {name: "annotations.md", data: encoder.encode(mdText)}
      ];

      for (const img of this.images) {
        const origBytes = new Uint8Array(img.data);
        entries.push({
          name: originalBundlePath(img.id, img.file),
          data: origBytes
        });

        const markedPng = await renderMarkedImagePng(img);
        entries.push({
          name: markedBundlePath(img.id, img.file),
          data: markedPng
        });

        const sortedComments = [...img.comments].sort((a, b) => a.number - b.number);
        for (const comment of sortedComments) {
          const cropPng = await renderCropImagePng(img, comment);
          entries.push({
            name: cropPathForComment(img.id, comment.number),
            data: cropPng
          });
        }
      }

      const zipBytes = buildZip(entries);
      const zipBuffer = new ArrayBuffer(zipBytes.byteLength);
      new Uint8Array(zipBuffer).set(zipBytes);
      triggerDownload(new Blob([zipBuffer], {type: "application/zip"}), "pinpoint-bundle.zip");
      this.showToast("Downloaded pinpoint-bundle.zip");
    } catch {
      this.pushError("Could not build export bundle.");
    } finally {
      this.isExportingBundle = false;
    }
  }
}

export const store = new PinpointStore();
