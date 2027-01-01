import {isJpegBytes, parseJpegExifOrientation, rawDimensionsFromDisplay} from "./exif";
import {sha256Hex} from "./hash";
import type {ExifOrientation, ImageSize, ImageSource} from "./types";

export interface IncomingFile {
  file: File;
  path: string;
  absolutePath?: string;
  source: ImageSource;
}

export interface DecodedImageData {
  file: string;
  path: string;
  source: ImageSource;
  sha256: string;
  type: string;
  bytes: number;
  width: number;
  height: number;
  isJpeg: boolean;
  orientation: ExifOrientation;
  rawWidth: number;
  rawHeight: number;
  data: ArrayBuffer;
  bitmap: ImageBitmap;
  thumbnailUrl: string;
}

const IGNORED_FOLDER_FILES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

function isIgnoredSystemFile(name: string): boolean {
  return IGNORED_FOLDER_FILES.has(name) || name.startsWith("._");
}

function normalizeRelativePath(rawPath: string, fallbackName: string): string {
  const cleaned = rawPath.replace(/\\/g, "/").replace(/^\/+/, "").replace(/^\.\//, "");
  return cleaned.length > 0 ? cleaned : fallbackName;
}

export function filesFromFileList(list: FileList | ReadonlyArray<File>): IncomingFile[] {
  const result: IncomingFile[] = [];
  for (const file of list) {
    if (isIgnoredSystemFile(file.name)) {
      continue;
    }
    const rel = (file as File & {webkitRelativePath?: string}).webkitRelativePath ?? "";
    result.push({
      file,
      path: normalizeRelativePath(rel, file.name),
      source: "file"
    });
  }
  return result.sort((a, b) => a.path.localeCompare(b.path, undefined, {numeric: true}));
}

interface FileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: FileSystemEntryLike[]) => void,
      error?: (err: unknown) => void
    ) => void;
  };
}

function readAllDirectoryEntries(dir: FileSystemEntryLike): Promise<FileSystemEntryLike[]> {
  return new Promise((resolve, reject) => {
    if (!dir.createReader) {
      resolve([]);
      return;
    }
    const reader = dir.createReader();
    const collected: FileSystemEntryLike[] = [];

    const readNext = (): void => {
      reader.readEntries(
        (batch) => {
          if (batch.length === 0) {
            resolve(collected);
          } else {
            collected.push(...batch);
            readNext();
          }
        },
        (err) => reject(err)
      );
    };
    readNext();
  });
}

async function traverseEntry(
  entry: FileSystemEntryLike,
  out: IncomingFile[],
  inFolder: boolean
): Promise<void> {
  if (entry.isFile && entry.file) {
    if (inFolder && isIgnoredSystemFile(entry.name)) {
      return;
    }
    const file = await new Promise<File>((resolve, reject) => {
      entry.file!(resolve, reject);
    });
    const rel = inFolder
      ? normalizeRelativePath(entry.fullPath, file.name)
      : file.name;
    out.push({file, path: rel, source: "file"});
    return;
  }

  if (entry.isDirectory) {
    const children = await readAllDirectoryEntries(entry);
    for (const child of children) {
      await traverseEntry(child, out, true);
    }
  }
}

export async function filesFromDataTransfer(dataTransfer: DataTransfer): Promise<IncomingFile[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries: FileSystemEntryLike[] = [];

  for (const item of items) {
    if (item.kind !== "file") {
      continue;
    }
    const withEntry = item as DataTransferItem & {
      webkitGetAsEntry?: () => FileSystemEntryLike | null;
    };
    const entry = withEntry.webkitGetAsEntry ? withEntry.webkitGetAsEntry() : null;
    if (entry) {
      entries.push(entry);
    }
  }

  if (entries.length > 0) {
    const collected: IncomingFile[] = [];
    for (const entry of entries) {
      await traverseEntry(entry, collected, entry.isDirectory);
    }
    return collected.sort((a, b) => a.path.localeCompare(b.path, undefined, {numeric: true}));
  }

  return filesFromFileList(Array.from(dataTransfer.files ?? []));
}

export function filesFromClipboard(data: DataTransfer | null): IncomingFile[] {
  if (!data) {
    return [];
  }
  const files: File[] = [];
  const items = Array.from(data.items ?? []);
  for (const item of items) {
    if (item.kind === "file") {
      const f = item.getAsFile();
      if (f) {
        files.push(f);
      }
    }
  }
  if (files.length === 0 && data.files) {
    files.push(...Array.from(data.files));
  }
  return files.map((file, idx) => {
    const fallbackName = `pasted-image-${idx + 1}.png`;
    const name = file.name && file.name.trim().length > 0 ? file.name : fallbackName;
    const namedFile =
      file.name === name ? file : new File([file], name, {type: file.type || "image/png"});
    return {file: namedFile, path: name, source: "pasted"};
  });
}

function isSvgFile(name: string, mimeType: string): boolean {
  return mimeType === "image/svg+xml" || /\.svg$/i.test(name);
}

function parseSvgLength(raw: string | null): number | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.endsWith("%")) {
    return null;
  }
  const match = /^([0-9]*\.?[0-9]+)\s*(px|pt|pc|mm|cm|in)?$/i.exec(trimmed);
  if (!match) {
    return null;
  }
  const num = Number.parseFloat(match[1]!);
  if (!Number.isFinite(num) || num <= 0) {
    return null;
  }
  const unit = (match[2] ?? "px").toLowerCase();
  const factor: Record<string, number> = {
    px: 1,
    pt: 96 / 72,
    pc: 16,
    in: 96,
    cm: 96 / 2.54,
    mm: 96 / 25.4
  };
  return num * (factor[unit] ?? 1);
}

function parseSvgViewBox(raw: string | null): ImageSize | null {
  if (!raw) {
    return null;
  }
  const parts = raw
    .trim()
    .split(/[\s,]+/)
    .map((p) => Number.parseFloat(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    return null;
  }
  const width = parts[2]!;
  const height = parts[3]!;
  if (width <= 0 || height <= 0) {
    return null;
  }
  return {width, height};
}

const DEFAULT_SVG_SIZE = 1024;

function prepareSvgForDecoding(svgText: string): {blob: Blob; width: number; height: number} {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgText, "image/svg+xml");
  const parseError = doc.querySelector("parsererror");
  const root = doc.documentElement;
  if (parseError || !root || root.localName.toLowerCase() !== "svg") {
    throw new Error("Invalid SVG markup");
  }

  const attrW = parseSvgLength(root.getAttribute("width"));
  const attrH = parseSvgLength(root.getAttribute("height"));
  const viewBox = parseSvgViewBox(root.getAttribute("viewBox"));

  let width: number;
  let height: number;

  if (attrW !== null && attrH !== null) {
    width = attrW;
    height = attrH;
  } else if (attrW !== null && viewBox !== null) {
    width = attrW;
    height = (attrW * viewBox.height) / viewBox.width;
  } else if (attrH !== null && viewBox !== null) {
    height = attrH;
    width = (attrH * viewBox.width) / viewBox.height;
  } else if (viewBox !== null) {
    width = viewBox.width;
    height = viewBox.height;
  } else if (attrW !== null) {
    width = attrW;
    height = attrW;
  } else if (attrH !== null) {
    width = attrH;
    height = attrH;
  } else {
    width = DEFAULT_SVG_SIZE;
    height = DEFAULT_SVG_SIZE;
  }

  const finalWidth = Math.max(1, Math.round(width));
  const finalHeight = Math.max(1, Math.round(height));

  root.setAttribute("width", String(finalWidth));
  root.setAttribute("height", String(finalHeight));
  if (!root.getAttribute("xmlns")) {
    root.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  }

  const serialized = new XMLSerializer().serializeToString(root);
  return {
    blob: new Blob([serialized], {type: "image/svg+xml;charset=utf-8"}),
    width: finalWidth,
    height: finalHeight
  };
}

function loadHtmlImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Browser could not decode image"));
    };
    img.src = url;
  });
}

export async function decodeBlobToBitmap(
  blob: Blob,
  fileName: string,
  mimeType: string
): Promise<ImageBitmap> {
  if (isSvgFile(fileName, mimeType)) {
    const text = await blob.text();
    const prepared = prepareSvgForDecoding(text);
    const img = await loadHtmlImage(prepared.blob);
    const canvas = document.createElement("canvas");
    canvas.width = prepared.width;
    canvas.height = prepared.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("2D canvas context unavailable");
    }
    ctx.drawImage(img, 0, 0, prepared.width, prepared.height);
    return createImageBitmap(canvas);
  }

  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(blob, {imageOrientation: "from-image"});
    } catch {
      // Fall back to HTMLImageElement decoding below
    }
  }

  const img = await loadHtmlImage(blob);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (w <= 0 || h <= 0) {
    throw new Error("Image has zero dimensions");
  }
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D canvas context unavailable");
  }
  ctx.drawImage(img, 0, 0, w, h);
  return createImageBitmap(canvas);
}

export async function createThumbnailUrl(bitmap: ImageBitmap): Promise<string> {
  const maxW = 140;
  const maxH = 104;
  const scale = Math.min(maxW / bitmap.width, maxH / bitmap.height, 1);
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return "";
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, w, h);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png")
  );
  return blob ? URL.createObjectURL(blob) : "";
}

let sampleCanvas: HTMLCanvasElement | null = null;
let sampleCtx: CanvasRenderingContext2D | null = null;

function toHexByte(n: number): string {
  return n.toString(16).padStart(2, "0").toUpperCase();
}

/**
 * Sample the exact color of displayed pixel (x, y) from an ImageBitmap.
 * Returns null if fully transparent (alpha === 0), #RRGGBB if opaque, or #RRGGBBAA.
 */
export function samplePixelColor(bitmap: ImageBitmap, x: number, y: number): string | null {
  if (x < 0 || y < 0 || x >= bitmap.width || y >= bitmap.height) {
    return null;
  }
  if (!sampleCanvas) {
    sampleCanvas = document.createElement("canvas");
    sampleCanvas.width = 1;
    sampleCanvas.height = 1;
    sampleCtx = sampleCanvas.getContext("2d", {willReadFrequently: true});
  }
  if (!sampleCtx) {
    return null;
  }
  sampleCtx.imageSmoothingEnabled = false;
  sampleCtx.clearRect(0, 0, 1, 1);
  sampleCtx.drawImage(bitmap, x, y, 1, 1, 0, 0, 1, 1);
  const pixel = sampleCtx.getImageData(0, 0, 1, 1).data;
  const r = pixel[0] ?? 0;
  const g = pixel[1] ?? 0;
  const b = pixel[2] ?? 0;
  const a = pixel[3] ?? 0;

  if (a === 0) {
    return null;
  }
  if (a === 255) {
    return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
  }
  return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}${toHexByte(a)}`;
}

function inferMimeType(fileName: string, fileType: string, isJpeg: boolean): string {
  if (fileType && fileType.trim().length > 0) {
    return fileType;
  }
  if (isJpeg) {
    return "image/jpeg";
  }
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    gif: "image/gif",
    svg: "image/svg+xml",
    avif: "image/avif",
    bmp: "image/bmp",
    ico: "image/x-icon"
  };
  return map[ext] ?? "application/octet-stream";
}

export async function decodeIncomingFile(incoming: IncomingFile): Promise<DecodedImageData> {
  const {file, path} = incoming;
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const isJpeg = isJpegBytes(bytes);
  const orientation = isJpeg ? parseJpegExifOrientation(bytes) : 1;
  const mimeType = inferMimeType(file.name, file.type, isJpeg);
  const data = bytes.slice().buffer;
  const blob = new Blob([data], {type: mimeType});

  const bitmap = await decodeBlobToBitmap(blob, file.name, mimeType);
  const width = bitmap.width;
  const height = bitmap.height;
  if (width <= 0 || height <= 0) {
    bitmap.close();
    throw new Error("Image decoded with empty dimensions");
  }

  const rawSize = rawDimensionsFromDisplay({width, height}, orientation);
  const [sha256, thumbnailUrl] = await Promise.all([
    sha256Hex(bytes),
    createThumbnailUrl(bitmap)
  ]);

  return {
    file: file.name,
    path,
    source: incoming.source,
    sha256,
    type: mimeType,
    bytes: bytes.byteLength,
    width,
    height,
    isJpeg,
    orientation,
    rawWidth: rawSize.width,
    rawHeight: rawSize.height,
    data,
    bitmap,
    thumbnailUrl
  };
}
