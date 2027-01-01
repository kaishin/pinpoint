import type {LoadedImage, PinComment} from "./types";

export interface PinDrawOptions {
  selected?: boolean;
  hovered?: boolean;
  scale?: number;
  bounds?: {width: number; height: number};
}

export interface PinHitGeometry {
  tipX: number;
  tipY: number;
  badgeCenterX: number;
  badgeCenterY: number;
  badgeWidth: number;
  badgeHeight: number;
}

const ACCENT_FILL = "#2563EB";
const ACCENT_SELECTED_FILL = "#1D4ED8";

/**
 * Compute pin badge geometry offset beside the exact pixel tip so the pixel
 * itself is never obscured. Flips direction cleanly if near top/right edges.
 */
export function computePinGeometry(
  tipX: number,
  tipY: number,
  number: number,
  scale = 1,
  bounds?: {width: number; height: number}
): PinHitGeometry {
  const digits = String(number).length;
  const badgeHeight = 20 * scale;
  const badgeWidth = Math.max(20 * scale, (12 + digits * 7.5) * scale);
  const offsetX = 14 * scale;
  const offsetY = 14 * scale;

  let dirX = 1;
  let dirY = -1;

  if (bounds) {
    if (tipX + offsetX + badgeWidth / 2 + 4 * scale > bounds.width) {
      dirX = -1;
    }
    if (tipY - offsetY - badgeHeight / 2 - 4 * scale < 0) {
      dirY = 1;
    }
  }

  return {
    tipX,
    tipY,
    badgeCenterX: tipX + dirX * (offsetX + badgeWidth * 0.25),
    badgeCenterY: tipY + dirY * (offsetY + badgeHeight * 0.25),
    badgeWidth,
    badgeHeight
  };
}

function drawRoundedPill(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  width: number,
  height: number
): void {
  const r = height / 2;
  const left = cx - width / 2;
  const top = cy - height / 2;
  ctx.beginPath();
  ctx.roundRect(left, top, width, height, r);
}

/**
 * Draw a high-contrast numbered pin whose tip marks (tipX, tipY) without
 * covering the target pixel. Shared between live canvas and exported marked copies.
 */
export function drawPin(
  ctx: CanvasRenderingContext2D,
  tipX: number,
  tipY: number,
  number: number,
  options: PinDrawOptions = {}
): PinHitGeometry {
  const scale = options.scale ?? 1;
  const selected = options.selected === true;
  const hovered = options.hovered === true;
  const geom = computePinGeometry(tipX, tipY, number, scale, options.bounds);

  ctx.save();

  // Stem connecting outer edge of open reticle to badge center
  const dx = geom.badgeCenterX - tipX;
  const dy = geom.badgeCenterY - tipY;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;
  const reticleRadius = 4.5 * scale;
  const stemStartX = tipX + ux * reticleRadius;
  const stemStartY = tipY + uy * reticleRadius;

  // Dual-stroke stem (white halo + dark core) for visibility on any background
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(stemStartX, stemStartY);
  ctx.lineTo(geom.badgeCenterX, geom.badgeCenterY);
  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = 3.5 * scale;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(stemStartX, stemStartY);
  ctx.lineTo(geom.badgeCenterX, geom.badgeCenterY);
  ctx.strokeStyle = selected ? ACCENT_SELECTED_FILL : "#18181B";
  ctx.lineWidth = 1.6 * scale;
  ctx.stroke();

  // Open target ring around (tipX, tipY) so the exact pixel remains visible
  ctx.beginPath();
  ctx.arc(tipX, tipY, reticleRadius, 0, Math.PI * 2);
  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = 3 * scale;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(tipX, tipY, reticleRadius, 0, Math.PI * 2);
  ctx.strokeStyle = selected ? ACCENT_SELECTED_FILL : "#18181B";
  ctx.lineWidth = 1.4 * scale;
  ctx.stroke();

  // Four tiny outward hairlines pointing straight to the exact pixel center
  const innerTick = reticleRadius + 1 * scale;
  const outerTick = reticleRadius + 4.5 * scale;
  const dirs: ReadonlyArray<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1]
  ];
  for (const [tx, ty] of dirs) {
    ctx.beginPath();
    ctx.moveTo(tipX + tx * innerTick, tipY + ty * innerTick);
    ctx.lineTo(tipX + tx * outerTick, tipY + ty * outerTick);
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 2.6 * scale;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(tipX + tx * innerTick, tipY + ty * innerTick);
    ctx.lineTo(tipX + tx * outerTick, tipY + ty * outerTick);
    ctx.strokeStyle = selected ? ACCENT_SELECTED_FILL : "#18181B";
    ctx.lineWidth = 1.2 * scale;
    ctx.stroke();
  }

  // Outer selection halo when selected or hovered
  if (selected || hovered) {
    drawRoundedPill(
      ctx,
      geom.badgeCenterX,
      geom.badgeCenterY,
      geom.badgeWidth + 6 * scale,
      geom.badgeHeight + 6 * scale
    );
    ctx.strokeStyle = selected ? ACCENT_FILL : "rgba(37, 99, 235, 0.55)";
    ctx.lineWidth = 2 * scale;
    ctx.stroke();
  }

  // Badge outer dark hairline (keeps white border legible on white backgrounds)
  drawRoundedPill(
    ctx,
    geom.badgeCenterX,
    geom.badgeCenterY,
    geom.badgeWidth + 3.5 * scale,
    geom.badgeHeight + 3.5 * scale
  );
  ctx.fillStyle = "rgba(0, 0, 0, 0.65)";
  ctx.fill();

  // Badge white ring (keeps badge legible on dark/busy backgrounds)
  drawRoundedPill(
    ctx,
    geom.badgeCenterX,
    geom.badgeCenterY,
    geom.badgeWidth + 2 * scale,
    geom.badgeHeight + 2 * scale
  );
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();

  // Badge solid accent fill
  drawRoundedPill(
    ctx,
    geom.badgeCenterX,
    geom.badgeCenterY,
    geom.badgeWidth,
    geom.badgeHeight
  );
  ctx.fillStyle = selected ? ACCENT_SELECTED_FILL : ACCENT_FILL;
  ctx.fill();

  // Pin number text
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `600 ${11.5 * scale}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(number), geom.badgeCenterX, geom.badgeCenterY + 0.5 * scale);

  ctx.restore();
  return geom;
}

async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) {
        resolve(result);
      } else {
        reject(new Error("Failed to encode PNG"));
      }
    }, "image/png");
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Render a copy of the displayed image with all numbered pins drawn at exact
 * pixel centers.
 */
export async function renderMarkedImagePng(image: LoadedImage): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D canvas context unavailable");
  }

  ctx.drawImage(image.bitmap, 0, 0, image.width, image.height);

  const longestEdge = Math.max(image.width, image.height);
  const scale = Math.max(1, Math.min(3.5, longestEdge / 1400));
  const sorted = [...image.comments].sort((a, b) => a.number - b.number);

  for (const comment of sorted) {
    drawPin(ctx, comment.x + 0.5, comment.y + 0.5, comment.number, {
      scale,
      bounds: {width: image.width, height: image.height}
    });
  }

  return canvasToPngBytes(canvas);
}

/**
 * Render a close-up nearest-neighbor crop centered on the exact pixel (x, y)
 * with a non-occluding crosshair framing the target pixel and a footer bar.
 */
export async function renderCropImagePng(
  image: LoadedImage,
  comment: PinComment
): Promise<Uint8Array> {
  const halfWindow = 32;
  const windowPixels = halfWindow * 2 + 1; // 65 x 65 image pixels
  const mag = 5; // 325 x 325 magnified crop area
  const cropSize = windowPixels * mag;
  const footerHeight = 28;

  const canvas = document.createElement("canvas");
  canvas.width = cropSize;
  canvas.height = cropSize + footerHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D canvas context unavailable");
  }

  // Neutral checkerboard background (visible if pixel is transparent or near edge)
  const tile = 10;
  for (let row = 0; row < cropSize; row += tile) {
    for (let col = 0; col < cropSize; col += tile) {
      const dark = ((row / tile + col / tile) & 1) === 1;
      ctx.fillStyle = dark ? "#D4D4D8" : "#F4F4F5";
      ctx.fillRect(col, row, tile, tile);
    }
  }

  // Source region in displayed image space
  const srcLeft = comment.x - halfWindow;
  const srcTop = comment.y - halfWindow;
  const clampLeft = Math.max(0, srcLeft);
  const clampTop = Math.max(0, srcTop);
  const clampRight = Math.min(image.width, srcLeft + windowPixels);
  const clampBottom = Math.min(image.height, srcTop + windowPixels);
  const srcW = clampRight - clampLeft;
  const srcH = clampBottom - clampTop;

  if (srcW > 0 && srcH > 0) {
    const dstX = (clampLeft - srcLeft) * mag;
    const dstY = (clampTop - srcTop) * mag;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      image.bitmap,
      clampLeft,
      clampTop,
      srcW,
      srcH,
      dstX,
      dstY,
      srcW * mag,
      srcH * mag
    );
  }

  // Target pixel box at exact center [halfWindow * mag, (halfWindow + 1) * mag)
  const targetX = halfWindow * mag;
  const targetY = halfWindow * mag;
  const centerLine = targetX + mag / 2;

  // Crosshair lines outside the target pixel box (dual contrast white + dark/accent)
  const gap = mag + 3;
  const drawCrosshairLines = (strokeStyle: string, lineWidth: number): void => {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    // Top
    ctx.moveTo(centerLine, 0);
    ctx.lineTo(centerLine, targetY - gap);
    // Bottom
    ctx.moveTo(centerLine, targetY + mag + gap);
    ctx.lineTo(centerLine, cropSize);
    // Left
    ctx.moveTo(0, centerLine);
    ctx.lineTo(targetX - gap, centerLine);
    // Right
    ctx.moveTo(targetX + mag + gap, centerLine);
    ctx.lineTo(cropSize, centerLine);
    ctx.stroke();
  };

  drawCrosshairLines("#FFFFFF", 3);
  drawCrosshairLines("#18181B", 1);

  // Open frame around the exact target pixel (leaves all 5x5 pixels of target untouched)
  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = 3;
  ctx.strokeRect(targetX - 1.5, targetY - 1.5, mag + 3, mag + 3);
  ctx.strokeStyle = ACCENT_FILL;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(targetX - 1.5, targetY - 1.5, mag + 3, mag + 3);

  // Footer strip below crop
  ctx.fillStyle = "#18181B";
  ctx.fillRect(0, cropSize, cropSize, footerHeight);
  ctx.fillStyle = "#F4F4F5";
  ctx.font = "600 12px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const colorLabel = comment.color ?? "transparent";
  ctx.fillText(
    `#${comment.number}  (${comment.x}, ${comment.y})  ${colorLabel}`,
    10,
    cropSize + footerHeight / 2
  );

  return canvasToPngBytes(canvas);
}
