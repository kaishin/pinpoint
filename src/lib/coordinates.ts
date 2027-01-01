import type {AreaName, ImageSize, PixelPoint, ScreenPoint, Viewport} from "./types";

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 64;

export function minZoomForImage(
  imageSize: ImageSize,
  viewportSize: ImageSize,
  padding = 32
): number {
  if (
    imageSize.width <= 0 ||
    imageSize.height <= 0 ||
    viewportSize.width <= 0 ||
    viewportSize.height <= 0
  ) {
    return MIN_ZOOM;
  }
  const availW = Math.max(1, viewportSize.width - padding * 2);
  const availH = Math.max(1, viewportSize.height - padding * 2);
  const fitZoom = Math.min(availW / imageSize.width, availH / imageSize.height);
  return Math.max(1e-6, Math.min(MIN_ZOOM, fitZoom));
}

export function clampZoom(zoom: number, minZoom = MIN_ZOOM): number {
  if (!Number.isFinite(zoom)) {
    return 1;
  }
  const lower = Number.isFinite(minZoom) && minZoom > 0 ? Math.min(minZoom, MAX_ZOOM) : MIN_ZOOM;
  return Math.min(MAX_ZOOM, Math.max(lower, zoom));
}

export function clampPixel(point: PixelPoint, imageSize: ImageSize): PixelPoint {
  const maxX = Math.max(0, imageSize.width - 1);
  const maxY = Math.max(0, imageSize.height - 1);
  return {
    x: Math.min(maxX, Math.max(0, Math.trunc(point.x))),
    y: Math.min(maxY, Math.max(0, Math.trunc(point.y)))
  };
}

/**
 * Convert CSS screen coordinates relative to the canvas element into exact
 * integer displayed image pixel coordinates. Returns null if outside the image.
 */
export function screenToImage(
  screenX: number,
  screenY: number,
  viewport: Viewport,
  imageSize: ImageSize
): PixelPoint | null {
  if (imageSize.width <= 0 || imageSize.height <= 0 || viewport.zoom <= 0) {
    return null;
  }
  const imgX = (screenX - viewport.offsetX) / viewport.zoom;
  const imgY = (screenY - viewport.offsetY) / viewport.zoom;
  if (imgX < 0 || imgX >= imageSize.width || imgY < 0 || imgY >= imageSize.height) {
    return null;
  }
  const x = Math.min(imageSize.width - 1, Math.floor(imgX));
  const y = Math.min(imageSize.height - 1, Math.floor(imgY));
  return {x, y};
}

/**
 * Convert CSS screen coordinates into the nearest valid image pixel, clamping
 * outside positions to the image edges. Used when dragging an existing pin.
 */
export function screenToImageClamped(
  screenX: number,
  screenY: number,
  viewport: Viewport,
  imageSize: ImageSize
): PixelPoint {
  if (imageSize.width <= 0 || imageSize.height <= 0 || viewport.zoom <= 0) {
    return {x: 0, y: 0};
  }
  const imgX = (screenX - viewport.offsetX) / viewport.zoom;
  const imgY = (screenY - viewport.offsetY) / viewport.zoom;
  return clampPixel({x: Math.floor(imgX), y: Math.floor(imgY)}, imageSize);
}

/**
 * Convert an integer image pixel to the CSS screen coordinates of that pixel's
 * visual center (x + 0.5, y + 0.5).
 */
export function imageToScreen(pixel: PixelPoint, viewport: Viewport): ScreenPoint {
  return {
    x: viewport.offsetX + (pixel.x + 0.5) * viewport.zoom,
    y: viewport.offsetY + (pixel.y + 0.5) * viewport.zoom
  };
}

/**
 * Convert canvas backing-store coordinates (scaled by devicePixelRatio) to
 * exact integer image pixel coordinates. Returns null if outside the image.
 */
export function canvasToImage(
  canvasX: number,
  canvasY: number,
  viewport: Viewport,
  imageSize: ImageSize,
  dpr: number
): PixelPoint | null {
  const safeDpr = dpr > 0 ? dpr : 1;
  return screenToImage(canvasX / safeDpr, canvasY / safeDpr, viewport, imageSize);
}

/**
 * Convert an integer image pixel to canvas backing-store coordinates of its center.
 */
export function imageToCanvas(
  pixel: PixelPoint,
  viewport: Viewport,
  dpr: number
): ScreenPoint {
  const safeDpr = dpr > 0 ? dpr : 1;
  const screen = imageToScreen(pixel, viewport);
  return {
    x: screen.x * safeDpr,
    y: screen.y * safeDpr
  };
}

/**
 * Get the CSS-pixel bounding rectangle of the image on the canvas.
 */
export function imageBoundsOnScreen(
  imageSize: ImageSize,
  viewport: Viewport
): {x: number; y: number; width: number; height: number} {
  return {
    x: viewport.offsetX,
    y: viewport.offsetY,
    width: imageSize.width * viewport.zoom,
    height: imageSize.height * viewport.zoom
  };
}

/**
 * Get the CSS-pixel bounding rectangle of a single image pixel on the canvas.
 */
export function pixelRectOnScreen(
  pixel: PixelPoint,
  viewport: Viewport
): {x: number; y: number; size: number} {
  return {
    x: viewport.offsetX + pixel.x * viewport.zoom,
    y: viewport.offsetY + pixel.y * viewport.zoom,
    size: viewport.zoom
  };
}

/**
 * Zoom around a specific CSS screen point so the image pixel beneath that
 * pointer stays stationary.
 */
export function zoomAtPoint(
  viewport: Viewport,
  screenX: number,
  screenY: number,
  targetZoom: number,
  minZoom = MIN_ZOOM
): Viewport {
  const nextZoom = clampZoom(targetZoom, minZoom);
  const imgX = (screenX - viewport.offsetX) / viewport.zoom;
  const imgY = (screenY - viewport.offsetY) / viewport.zoom;
  return {
    zoom: nextZoom,
    offsetX: screenX - imgX * nextZoom,
    offsetY: screenY - imgY * nextZoom
  };
}

/**
 * Compute a centered fit-to-viewport transform for an image.
 */
export function fitToViewport(
  imageSize: ImageSize,
  viewportSize: ImageSize,
  padding = 32
): Viewport {
  if (
    imageSize.width <= 0 ||
    imageSize.height <= 0 ||
    viewportSize.width <= 0 ||
    viewportSize.height <= 0
  ) {
    return {zoom: 1, offsetX: 0, offsetY: 0};
  }
  const availW = Math.max(1, viewportSize.width - padding * 2);
  const availH = Math.max(1, viewportSize.height - padding * 2);
  const minZoom = minZoomForImage(imageSize, viewportSize, padding);
  const rawZoom = Math.min(availW / imageSize.width, availH / imageSize.height, 1);
  const zoom = clampZoom(rawZoom, minZoom);
  return {
    zoom,
    offsetX: (viewportSize.width - imageSize.width * zoom) / 2,
    offsetY: (viewportSize.height - imageSize.height * zoom) / 2
  };
}

/**
 * Compute a centered 100% (1:1 CSS pixel) viewport for an image.
 */
export function actualSizeViewport(imageSize: ImageSize, viewportSize: ImageSize): Viewport {
  return {
    zoom: 1,
    offsetX: (viewportSize.width - imageSize.width) / 2,
    offsetY: (viewportSize.height - imageSize.height) / 2
  };
}

/**
 * Center the viewport on a specific image pixel without changing zoom.
 */
export function centerOnPixel(
  pixel: PixelPoint,
  viewport: Viewport,
  viewportSize: ImageSize
): Viewport {
  return {
    zoom: viewport.zoom,
    offsetX: viewportSize.width / 2 - (pixel.x + 0.5) * viewport.zoom,
    offsetY: viewportSize.height / 2 - (pixel.y + 0.5) * viewport.zoom
  };
}

/**
 * Compute 2-decimal percentages for a pixel's center within the image.
 */
export function percentFromPixel(
  pixel: PixelPoint,
  imageSize: ImageSize
): {xPercent: number; yPercent: number} {
  const xPercent =
    imageSize.width > 0
      ? Math.round(((pixel.x + 0.5) / imageSize.width) * 10000) / 100
      : 0;
  const yPercent =
    imageSize.height > 0
      ? Math.round(((pixel.y + 0.5) / imageSize.height) * 10000) / 100
      : 0;
  return {xPercent, yPercent};
}

/**
 * Classify a pixel into one of nine human-readable image regions.
 */
export function areaFromPixel(pixel: PixelPoint, imageSize: ImageSize): AreaName {
  const rx = imageSize.width > 0 ? (pixel.x + 0.5) / imageSize.width : 0.5;
  const ry = imageSize.height > 0 ? (pixel.y + 0.5) / imageSize.height : 0.5;

  const col = rx < 1 / 3 ? "left" : rx < 2 / 3 ? "center" : "right";
  const row = ry < 1 / 3 ? "top" : ry < 2 / 3 ? "middle" : "bottom";

  if (row === "middle" && col === "center") {
    return "center";
  }
  return `${row} ${col}` as AreaName;
}
