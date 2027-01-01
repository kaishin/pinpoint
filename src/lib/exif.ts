import type {ExifOrientation, ImageSize, PixelPoint} from "./types";

export function isJpegBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
}

export function swapsAxes(orientation: ExifOrientation): boolean {
  return orientation >= 5 && orientation <= 8;
}

/**
 * Parse EXIF Orientation tag (0x0112) from a JPEG buffer.
 * Returns 1 if not a JPEG or if the orientation tag is absent/invalid.
 */
export function parseJpegExifOrientation(bytes: Uint8Array): ExifOrientation {
  if (!isJpegBytes(bytes)) {
    return 1;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;

  while (offset + 1 < bytes.length) {
    // Skip any fill 0xFF bytes before marker
    while (offset < bytes.length && bytes[offset] !== 0xff) {
      offset += 1;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.length) {
      return 1;
    }

    const marker = bytes[offset];
    offset += 1;

    // SOS (0xDA) or EOI (0xD9): stop scanning metadata segments
    if (marker === 0xda || marker === 0xd9) {
      return 1;
    }

    // Standalone markers without length payload
    if (
      marker === 0x01 ||
      (marker !== undefined && marker >= 0xd0 && marker <= 0xd7)
    ) {
      continue;
    }

    if (offset + 2 > bytes.length) {
      return 1;
    }

    const segmentLength = view.getUint16(offset, false);
    if (segmentLength < 2 || offset + segmentLength > bytes.length) {
      return 1;
    }

    // APP1 marker (0xE1) with "Exif\0\0" header
    if (marker === 0xe1 && segmentLength >= 16) {
      const payloadStart = offset + 2;
      const isExifHeader =
        bytes[payloadStart] === 0x45 &&
        bytes[payloadStart + 1] === 0x78 &&
        bytes[payloadStart + 2] === 0x69 &&
        bytes[payloadStart + 3] === 0x66 &&
        bytes[payloadStart + 4] === 0x00 &&
        bytes[payloadStart + 5] === 0x00;

      if (isExifHeader) {
        const tiffStart = payloadStart + 6;
        const segmentEnd = offset + segmentLength;
        const parsed = parseTiffOrientation(view, tiffStart, segmentEnd);
        if (parsed !== null) {
          return parsed;
        }
      }
    }

    offset += segmentLength;
  }

  return 1;
}

function parseTiffOrientation(
  view: DataView,
  tiffStart: number,
  segmentEnd: number
): ExifOrientation | null {
  if (tiffStart + 8 > segmentEnd) {
    return null;
  }

  const byteOrder = view.getUint16(tiffStart, false);
  let littleEndian: boolean;
  if (byteOrder === 0x4949) {
    littleEndian = true;
  } else if (byteOrder === 0x4d4d) {
    littleEndian = false;
  } else {
    return null;
  }

  const magic = view.getUint16(tiffStart + 2, littleEndian);
  if (magic !== 42) {
    return null;
  }

  const ifd0Offset = view.getUint32(tiffStart + 4, littleEndian);
  const ifdStart = tiffStart + ifd0Offset;
  if (ifdStart + 2 > segmentEnd) {
    return null;
  }

  const entryCount = view.getUint16(ifdStart, littleEndian);
  for (let i = 0; i < entryCount; i += 1) {
    const entryOffset = ifdStart + 2 + i * 12;
    if (entryOffset + 12 > segmentEnd) {
      break;
    }
    const tag = view.getUint16(entryOffset, littleEndian);
    if (tag === 0x0112) {
      const value = view.getUint16(entryOffset + 8, littleEndian);
      if (value >= 1 && value <= 8) {
        return value as ExifOrientation;
      }
      return 1;
    }
  }

  return null;
}

/**
 * Given displayed (post-EXIF) dimensions and EXIF orientation, compute the
 * unrotated stored (raw) dimensions.
 */
export function rawDimensionsFromDisplay(
  displaySize: ImageSize,
  orientation: ExifOrientation
): ImageSize {
  if (swapsAxes(orientation)) {
    return {width: displaySize.height, height: displaySize.width};
  }
  return {width: displaySize.width, height: displaySize.height};
}

/**
 * Given unrotated stored (raw) dimensions and EXIF orientation, compute the
 * displayed (post-EXIF) dimensions.
 */
export function displayDimensionsFromRaw(
  rawSize: ImageSize,
  orientation: ExifOrientation
): ImageSize {
  if (swapsAxes(orientation)) {
    return {width: rawSize.height, height: rawSize.width};
  }
  return {width: rawSize.width, height: rawSize.height};
}

/**
 * Map a raw (unrotated stored) pixel coordinate to the displayed (post-EXIF)
 * pixel coordinate.
 */
export function rawToDisplay(
  rawPoint: PixelPoint,
  rawSize: ImageSize,
  orientation: ExifOrientation
): PixelPoint {
  const {x: rx, y: ry} = rawPoint;
  const {width: W, height: H} = rawSize;

  switch (orientation) {
    case 1:
      return {x: rx, y: ry};
    case 2:
      return {x: W - 1 - rx, y: ry};
    case 3:
      return {x: W - 1 - rx, y: H - 1 - ry};
    case 4:
      return {x: rx, y: H - 1 - ry};
    case 5:
      return {x: ry, y: rx};
    case 6:
      return {x: H - 1 - ry, y: rx};
    case 7:
      return {x: H - 1 - ry, y: W - 1 - rx};
    case 8:
      return {x: ry, y: W - 1 - rx};
  }
}

/**
 * Map a displayed (post-EXIF) pixel coordinate back to the unrotated stored
 * (raw) pixel coordinate. Exact inverse of rawToDisplay for all 8 orientations.
 */
export function displayToRaw(
  displayPoint: PixelPoint,
  displaySize: ImageSize,
  orientation: ExifOrientation
): PixelPoint {
  const {x: dx, y: dy} = displayPoint;
  const {width: dw, height: dh} = displaySize;

  switch (orientation) {
    case 1:
      return {x: dx, y: dy};
    case 2:
      return {x: dw - 1 - dx, y: dy};
    case 3:
      return {x: dw - 1 - dx, y: dh - 1 - dy};
    case 4:
      return {x: dx, y: dh - 1 - dy};
    case 5:
      return {x: dy, y: dx};
    case 6:
      return {x: dy, y: dw - 1 - dx};
    case 7:
      return {x: dh - 1 - dy, y: dw - 1 - dx};
    case 8:
      return {x: dh - 1 - dy, y: dx};
  }
}
