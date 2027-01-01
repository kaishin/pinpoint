import type {MarkdownDocument} from "./markdown";

export type ExifOrientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export type ImageSource = "file" | "pasted";

export type AreaName =
  | "top left"
  | "top center"
  | "top right"
  | "middle left"
  | "center"
  | "middle right"
  | "bottom left"
  | "bottom center"
  | "bottom right";

export interface ImageSize {
  width: number;
  height: number;
}

export interface PixelPoint {
  x: number;
  y: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface Viewport {
  zoom: number;
  offsetX: number;
  offsetY: number;
}

interface CommentBase {
  id: string;
  number: number;
  text: string;
  createdAt: string;
  updatedAt: string;
}

/** A comment on one pixel of an image. */
export interface PinComment extends CommentBase {
  x: number;
  y: number;
  color: string | null;
}

/** A comment on a passage of a document: offsets in its rendered text, end not included. */
export interface TextComment extends CommentBase {
  start: number;
  end: number;
}

export type AnyComment = PinComment | TextComment;

export interface StoredImageRecord {
  id: string;
  order: number;
  file: string;
  path: string;
  /** Known only when the image was opened from the command line. */
  absolutePath?: string;
  source?: ImageSource;
  sha256: string;
  type: string;
  bytes: number;
  width: number;
  height: number;
  isJpeg: boolean;
  orientation: ExifOrientation;
  rawWidth: number;
  rawHeight: number;
  nextPinNumber: number;
  comments: PinComment[];
  data: ArrayBuffer;
  viewport?: Viewport;
}

export interface LoadedImage extends StoredImageRecord {
  bitmap: ImageBitmap;
  thumbnailUrl: string;
}

export interface StoredDocumentRecord {
  id: string;
  order: number;
  file: string;
  path: string;
  /** Known only when the document was opened from the command line. */
  absolutePath?: string;
  source?: ImageSource;
  sha256: string;
  type: string;
  bytes: number;
  nextPinNumber: number;
  comments: TextComment[];
  data: ArrayBuffer;
  scrollTop?: number;
}

export interface LoadedDocument extends StoredDocumentRecord {
  parsed: MarkdownDocument;
}

export type LoadedItem = LoadedImage | LoadedDocument;

export interface ExportComment {
  id: string;
  number: number;
  x: number;
  y: number;
  rawX?: number;
  rawY?: number;
  xPercent: number;
  yPercent: number;
  area: AreaName;
  color: string | null;
  text: string;
  crop?: string;
}

export interface ExportImage {
  id: string;
  file: string;
  path: string;
  absolutePath?: string;
  source?: "pasted";
  sha256: string;
  type: string;
  bytes: number;
  width: number;
  height: number;
  orientation?: ExifOrientation;
  rawWidth?: number;
  rawHeight?: number;
  comments: ExportComment[];
}

export interface ExportTextComment {
  id: string;
  number: number;
  /** The selected text as the person saw it. */
  quote: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  /** The Markdown between the two positions. */
  source: string;
  text: string;
}

export interface ExportDocument {
  id: string;
  file: string;
  path: string;
  absolutePath?: string;
  source?: "pasted";
  sha256: string;
  type: string;
  bytes: number;
  lines: number;
  comments: ExportTextComment[];
}

export interface AnnotationExport {
  schema: "pinpoint/1";
  createdAt: string;
  coordinateSpace: "Image pixels as displayed, after EXIF orientation. Origin top left, x right, y down.";
  images: ExportImage[];
  /** Both are present only when a document is open. */
  textPositions?: "Lines and columns in the Markdown file start at 1. Columns count UTF-16 units. The end is just after the last character.";
  documents?: ExportDocument[];
}

export type ExportSourceDocument = Omit<StoredDocumentRecord, "data" | "order" | "nextPinNumber"> & {
  parsed: MarkdownDocument;
};

export interface ExportSourceImage {
  id: string;
  file: string;
  path: string;
  /** Known only when the image was opened from the command line. */
  absolutePath?: string;
  source?: ImageSource;
  sha256: string;
  type: string;
  bytes: number;
  width: number;
  height: number;
  isJpeg: boolean;
  orientation: ExifOrientation;
  rawWidth: number;
  rawHeight: number;
  comments: ReadonlyArray<{
    id: string;
    number: number;
    x: number;
    y: number;
    color: string | null;
    text: string;
  }>;
}
