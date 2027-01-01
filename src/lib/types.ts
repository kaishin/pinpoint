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

export interface PinComment {
  id: string;
  number: number;
  x: number;
  y: number;
  color: string | null;
  text: string;
  createdAt: string;
  updatedAt: string;
}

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

export interface AnnotationExport {
  schema: "pinpoint/1";
  createdAt: string;
  coordinateSpace: "Image pixels as displayed, after EXIF orientation. Origin top left, x right, y down.";
  images: ExportImage[];
}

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
