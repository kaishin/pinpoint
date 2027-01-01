import {clampPixel} from "./coordinates";
import {
  flushEditorState,
  removePinComment,
  restorePinComment,
  type CommentItemState,
  type DraftData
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
import {decodeMarkdown, isMarkdownFile, MarkdownDocument, type TextRange} from "./markdown";
import {sha256Hex} from "./hash";
import {
  currentSessionId,
  downloadSessionImages,
  listSessionImages,
  saveSession
} from "./session";
import {
  clearAllStored,
  clearPendingEditorSync,
  deleteStoredDocument,
  deleteStoredImage,
  loadAllStored,
  savePendingEditorSync,
  saveStoredDocument,
  saveStoredImage,
  saveStoredMeta,
  takePendingEditorSync,
  useSessionStorage
} from "./storage";
import type {
  AnyComment,
  LoadedDocument,
  LoadedImage,
  LoadedItem,
  StoredDocumentRecord,
  StoredImageRecord,
  Viewport
} from "./types";
import {buildZip, type ZipEntry} from "./zip";

export interface NoticeItem {
  id: string;
  message: string;
}

interface DeletedCommentUndo {
  imageId: string;
  comment: AnyComment;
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

export function isDocument(item: LoadedItem): item is LoadedDocument {
  return "parsed" in item;
}

function toStoredDocument(doc: LoadedDocument): StoredDocumentRecord {
  const {parsed: _, ...record} = doc;
  return {...record, comments: doc.comments.map((comment) => ({...comment}))};
}

/** Pins mark pixels. Comments in a document have no pin. */
function labelOf(comment: AnyComment): string {
  return `${"start" in comment ? "comment" : "pin"} #${comment.number}`;
}

function count(amount: number, noun: string): string {
  return `${amount} ${noun}${amount === 1 ? "" : "s"}`;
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
  documents = $state<LoadedDocument[]>([]);
  /** The open image or document. */
  activeImageId = $state<string | null>(null);
  selectedCommentId = $state<string | null>(null);
  editingCommentId = $state<string | null>(null);
  draftPin = $state<DraftData | null>(null);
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

  /** Images and documents in the order in which they were opened. */
  get items(): LoadedItem[] {
    return [...this.images, ...this.documents].sort((a, b) => a.order - b.order);
  }

  get activeItem(): LoadedItem | null {
    return this.findItem(this.activeImageId);
  }

  get activeImage(): LoadedImage | null {
    return this.images.find((img) => img.id === this.activeImageId) ?? null;
  }

  get activeDocument(): LoadedDocument | null {
    return this.documents.find((doc) => doc.id === this.activeImageId) ?? null;
  }

  private findItem(id: string | null): LoadedItem | null {
    return (
      this.images.find((img) => img.id === id) ??
      this.documents.find((doc) => doc.id === id) ??
      null
    );
  }

  private findComment(id: string | null): AnyComment | null {
    const comments: AnyComment[] = this.activeItem?.comments ?? [];
    return comments.find((c) => c.id === id) ?? null;
  }

  get selectedComment(): AnyComment | null {
    return this.findComment(this.selectedCommentId);
  }

  get editingComment(): AnyComment | null {
    return this.findComment(this.editingCommentId);
  }

  get totalCommentCount(): number {
    return this.items.reduce((total, item) => total + item.comments.length, 0);
  }

  get duplicateFileNames(): Set<string> {
    const counts = new Map<string, number>();
    for (const img of this.items) {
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
    const open = new Set(this.items.flatMap((img) => img.absolutePath ?? []));
    try {
      const images = await listSessionImages(open);
      const total = open.size + images.length;
      let failed = 0;
      this.sessionLoading = {done: open.size, total};
      // The person can already work on the first images, so this never moves the selection.
      for await (const item of downloadSessionImages(images)) {
        try {
          if (!item) {
            throw new Error("The file did not arrive");
          }
          const id = await this.addFile(item);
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
        this.pushError(`${failed} of ${total} files did not load. Reload the page to try again.`);
      }
    } catch {
      this.pushError("Could not load the files of this session. Reload the page to try again.");
    } finally {
      this.sessionLoading = null;
    }
  }

  /** Everything the agent should see now, including text that is still being typed. */
  sessionSnapshot(): {json: string; markdown: string; count: number} {
    const typed = flushEditorState<AnyComment>({
      images: this.items,
      draftPin: this.draftPin,
      editingImageId: this.activeImageId,
      editingCommentId: this.editingCommentId,
      editorText: this.editorText
    });
    const withTyped = <T extends LoadedItem>(items: T[]): T[] =>
      items.map((item) =>
        typed.comments && item.id === typed.imageId ? {...item, comments: typed.comments} : item
      );
    const images = withTyped(this.images);
    const documents = withTyped(this.documents);
    const data = buildExportData(images, {documents, baseFolder: this.baseFolder});
    return {
      json: serializeExportJson(data),
      markdown: renderMarkdown(data),
      count: [...images, ...documents].reduce((sum, item) => sum + item.comments.length, 0)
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
      const {images: stored, documents: storedDocuments, meta} = await loadAllStored();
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

      const loadedDocuments: LoadedDocument[] = [];
      for (const rec of storedDocuments) {
        try {
          const parsed = new MarkdownDocument(decodeMarkdown(rec.data));
          loadedDocuments.push({...rec, parsed});
          this.nextImageSeq = Math.max(this.nextImageSeq, Number(rec.id.split("-")[1]) + 1);
        } catch {
          this.pushError(`Could not restore "${rec.path}" from browser storage.`);
        }
      }
      const items: LoadedItem[] = [...loaded, ...loadedDocuments];

      // Apply any editor text captured synchronously before page close/reload
      const pending = takePendingEditorSync();
      if (pending && pending.editorText.trim().length > 0) {
        const alreadySavedDraft =
          pending.draftPin !== null &&
          items
            .find((i) => i.id === pending.draftPin!.imageId)
            ?.comments.some(
              (c) =>
                c.number === pending.draftPin!.number &&
                c.text === pending.editorText.replace(/\r\n?/g, "\n")
            );
        if (!alreadySavedDraft) {
          const flushed = flushEditorState<AnyComment>({
            images: items,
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
            const targetImg = items.find((i) => i.id === flushed.imageId);
            if (targetImg) {
              if (flushed.nextPinNumber !== undefined) {
                targetImg.nextPinNumber = flushed.nextPinNumber;
              }
              (targetImg as CommentItemState).comments = flushed.comments;
              this.persistItem(targetImg);
            }
          }
        }
      }

      this.images = loaded;
      this.documents = loadedDocuments;

      if (meta.activeImageId && items.some((item) => item.id === meta.activeImageId)) {
        this.activeImageId = meta.activeImageId;
      } else {
        this.activeImageId = this.items[0]?.id ?? null;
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

  private persistItem(image: LoadedItem): void {
    void (isDocument(image)
      ? saveStoredDocument(toStoredDocument(image))
      : saveStoredImage(toStoredRecord(image))
    )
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

  private nextOrder(): number {
    return Math.max(-1, ...this.items.map((item) => item.order)) + 1;
  }

  private addFile(item: IncomingFile): Promise<string> {
    return isMarkdownFile(item.file.name, item.file.type)
      ? this.addDocument(item)
      : this.addImage(item);
  }

  private async addDocument(item: IncomingFile): Promise<string> {
    const data = await item.file.arrayBuffer();
    const parsed = new MarkdownDocument(decodeMarkdown(data));
    const sha256 = await sha256Hex(new Uint8Array(data));
    const record: LoadedDocument = {
      id: `doc-${this.nextImageSeq}`,
      order: this.nextOrder(),
      file: item.file.name,
      path: item.path,
      absolutePath: item.absolutePath,
      source: item.source,
      sha256,
      type: "text/markdown",
      bytes: data.byteLength,
      nextPinNumber: 1,
      comments: [],
      data,
      parsed
    };
    this.nextImageSeq += 1;
    this.documents = [...this.documents, record];
    this.persistItem(record);
    return record.id;
  }

  private async addImage(item: IncomingFile): Promise<string> {
    const decoded = await decodeIncomingFile(item);
    const id = `img-${this.nextImageSeq}`;
    this.nextImageSeq += 1;
    const order = this.nextOrder();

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
    this.persistItem(record);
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
          const id = await this.addFile(item);
          if (!firstAddedId) {
            firstAddedId = id;
          }
          addedCount += 1;
        } catch {
          this.pushError(
            isMarkdownFile(item.file.name, item.file.type)
              ? `Could not read "${item.path}". The file is not UTF-8 text.`
              : `Could not decode "${item.path}". The browser cannot decode this file format.`
          );
        }
      }

      if (firstAddedId) {
        this.selectImage(firstAddedId);
        this.persistMeta();
        if (addedCount === 1) {
          this.announce(`Opened ${this.findItem(firstAddedId)?.file ?? "file"}.`);
        } else {
          this.announce(`Opened ${addedCount} files.`);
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
  flushEditor(): AnyComment | null {
    if (!this.draftPin && !this.editingCommentId) {
      return null;
    }

    const result = flushEditorState<AnyComment>({
      images: this.items,
      draftPin: this.draftPin,
      editingImageId: this.activeImageId,
      editingCommentId: this.editingCommentId,
      editorText: this.editorText
    });

    this.draftPin = null;
    this.editingCommentId = null;
    this.editorText = "";

    if (result.action === "commit-draft" && result.imageId && result.comment) {
      const img = this.findItem(result.imageId);
      if (img && result.comments && result.nextPinNumber !== undefined) {
        img.nextPinNumber = result.nextPinNumber;
        (img as CommentItemState).comments = result.comments;
        this.selectedCommentId = result.comment.id;
        this.persistItem(img);
        const place = "x" in result.comment ? ` at ${result.comment.x}, ${result.comment.y}` : "";
        this.announce(`Saved ${labelOf(result.comment)}${place}.`);
      }
      return result.comment;
    }

    if (result.action === "update-comment" && result.imageId && result.comment) {
      const img = this.findItem(result.imageId);
      if (img && result.comments) {
        (img as CommentItemState).comments = result.comments;
        this.persistItem(img);
        this.announce(`Updated ${labelOf(result.comment)}.`);
      }
      return result.comment;
    }

    return null;
  }

  selectImage(id: string): void {
    if (!this.findItem(id)) {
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
    this.persistViewLater(imageId);
  }

  updateScroll(documentId: string, scrollTop: number): void {
    const doc = this.documents.find((item) => item.id === documentId);
    if (doc) {
      doc.scrollTop = scrollTop;
      this.persistViewLater(documentId);
    }
  }

  private persistViewLater(imageId: string): void {
    const existingTimer = this.viewportSaveTimers.get(imageId);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }
    const timer = setTimeout(() => {
      this.viewportSaveTimers.delete(imageId);
      const current = this.findItem(imageId);
      if (current) {
        this.persistItem(current);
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

  startDraftComment(range: TextRange): void {
    const doc = this.activeDocument;
    if (!doc) {
      return;
    }
    this.flushEditor();
    this.selectedCommentId = null;
    this.draftPin = {
      imageId: doc.id,
      number: doc.nextPinNumber,
      start: range.start,
      end: range.end
    };
  }

  cancelDraftPin(): void {
    this.draftPin = null;
    this.editorText = "";
    clearPendingEditorSync();
  }

  commitDraftPin(text: string): AnyComment | null {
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
      const target = this.findComment(commentId);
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
    const target = this.findComment(commentId);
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
    const img = this.activeItem;
    if (!img) {
      return;
    }
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      return;
    }
    const target = this.findComment(commentId);
    if (!target) {
      return;
    }
    target.text = text.replace(/\r\n?/g, "\n");
    target.updatedAt = new Date().toISOString();
    this.persistItem(img);
    this.announce(`Updated ${labelOf(target)}.`);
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
      this.persistItem(img);
    }
  }

  nudgeSelectedComment(dx: number, dy: number): void {
    const img = this.activeImage;
    const comment = this.selectedComment;
    if (!img || !comment || !("x" in comment)) {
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
    const img: CommentItemState | null = this.activeItem;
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
    this.persistItem(img as LoadedItem);
    this.showToast(`Deleted ${labelOf(removed)}`, true);
  }

  undoLastDelete(): boolean {
    const entry = this.undoStack.pop();
    if (!entry) {
      return false;
    }
    this.flushEditor();
    const img: CommentItemState | null = this.findItem(entry.imageId);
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
    this.persistItem(img as LoadedItem);
    this.persistMeta();
    this.showToast(`Restored ${labelOf(entry.comment)}`, false);
    return true;
  }

  removeItem(imageId: string): void {
    this.flushEditor();
    const items = this.items;
    const idx = items.findIndex((i) => i.id === imageId);
    const removed = items[idx];
    if (!removed) {
      return;
    }
    if (!isDocument(removed)) {
      removed.bitmap.close();
      if (removed.thumbnailUrl) {
        URL.revokeObjectURL(removed.thumbnailUrl);
      }
    }
    // A late save of the position would bring the removed file back.
    clearTimeout(this.viewportSaveTimers.get(imageId));
    this.viewportSaveTimers.delete(imageId);

    this.undoStack = this.undoStack.filter((u) => u.imageId !== imageId);
    this.images = this.images.filter((i) => i.id !== imageId);
    this.documents = this.documents.filter((i) => i.id !== imageId);
    const remaining = this.items;

    if (this.activeImageId === imageId) {
      const next = remaining[Math.min(idx, remaining.length - 1)] ?? null;
      this.activeImageId = next?.id ?? null;
      this.selectedCommentId = null;
      this.editingCommentId = null;
      this.draftPin = null;
    }

    void (isDocument(removed) ? deleteStoredDocument : deleteStoredImage)(imageId).catch(() => {});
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
    this.documents = [];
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
    this.showToast("Cleared all files and comments");
  }

  getMarkdownForAgent(): string {
    this.flushEditor();
    const data = buildExportData(this.images, {
      documents: this.documents,
      baseFolder: this.baseFolder,
      includeCrops: false
    });
    return renderMarkdown(data);
  }

  getJsonExport(): string {
    this.flushEditor();
    const data = buildExportData(this.images, {
      documents: this.documents,
      baseFolder: this.baseFolder,
      includeCrops: false
    });
    return serializeExportJson(data);
  }

  async copyForAgent(): Promise<void> {
    this.flushEditor();
    if (this.items.length === 0) {
      return;
    }
    const markdown = this.getMarkdownForAgent();
    try {
      await navigator.clipboard.writeText(markdown);
      const parts = [
        ...(this.images.length > 0 ? [count(this.images.length, "image")] : []),
        ...(this.documents.length > 0 ? [count(this.documents.length, "document")] : []),
        count(this.totalCommentCount, "comment")
      ];
      this.showToast(`Copied Markdown (${parts.join(", ")})`);
    } catch {
      this.pushError("Clipboard write failed. Check browser clipboard permissions.");
    }
  }

  downloadJson(): void {
    this.flushEditor();
    if (this.items.length === 0) {
      return;
    }
    const json = this.getJsonExport();
    const blob = new Blob([json], {type: "application/json;charset=utf-8"});
    triggerDownload(blob, "annotations.json");
    this.showToast("Downloaded annotations.json");
  }

  async downloadBundle(): Promise<void> {
    this.flushEditor();
    if (this.items.length === 0 || this.isExportingBundle) {
      return;
    }
    this.isExportingBundle = true;
    try {
      const encoder = new TextEncoder();
      const data = buildExportData(this.images, {
      documents: this.documents,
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

      for (const doc of this.documents) {
        entries.push({
          name: originalBundlePath(doc.id, doc.file),
          data: new Uint8Array(doc.data)
        });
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
