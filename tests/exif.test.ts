import {describe, expect, it} from "vitest";
import {
  displayDimensionsFromRaw,
  displayToRaw,
  parseJpegExifOrientation,
  rawDimensionsFromDisplay,
  rawToDisplay
} from "../src/lib/exif";
import type {ExifOrientation} from "../src/lib/types";

function buildMinimalExifJpeg(
  orientation: ExifOrientation,
  littleEndian: boolean
): Uint8Array {
  // Minimal valid JPEG SOI + APP1(Exif) + EOI
  const buf = new Uint8Array(2 + 2 + 2 + 6 + 8 + 2 + 12 + 4 + 2);
  const view = new DataView(buf.buffer);
  let pos = 0;

  // SOI
  buf[pos++] = 0xff;
  buf[pos++] = 0xd8;

  // APP1 marker
  buf[pos++] = 0xff;
  buf[pos++] = 0xe1;

  // Segment length (from length field to end of APP1)
  const app1Length = 2 + 6 + 8 + 2 + 12 + 4;
  view.setUint16(pos, app1Length, false);
  pos += 2;

  // "Exif\0\0"
  buf.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], pos);
  pos += 6;

  // TIFF header
  buf[pos++] = littleEndian ? 0x49 : 0x4d;
  buf[pos++] = littleEndian ? 0x49 : 0x4d;
  view.setUint16(pos, 42, littleEndian);
  pos += 2;
  view.setUint32(pos, 8, littleEndian); // IFD0 offset
  pos += 4;

  // IFD0: 1 entry (Orientation = 0x0112)
  view.setUint16(pos, 1, littleEndian);
  pos += 2;
  view.setUint16(pos, 0x0112, littleEndian); // tag
  pos += 2;
  view.setUint16(pos, 3, littleEndian); // type SHORT
  pos += 2;
  view.setUint32(pos, 1, littleEndian); // count 1
  pos += 4;
  view.setUint16(pos, orientation, littleEndian); // value
  pos += 2;
  view.setUint16(pos, 0, littleEndian); // padding
  pos += 2;
  view.setUint32(pos, 0, littleEndian); // next IFD
  pos += 4;

  // EOI
  buf[pos++] = 0xff;
  buf[pos++] = 0xd9;

  return buf;
}

describe("exif: all eight orientations", () => {
  const allOrientations: ExifOrientation[] = [1, 2, 3, 4, 5, 6, 7, 8];

  it("parses all 8 EXIF orientations in both little-endian and big-endian JPEGs", () => {
    for (const orientation of allOrientations) {
      expect(parseJpegExifOrientation(buildMinimalExifJpeg(orientation, true))).toBe(orientation);
      expect(parseJpegExifOrientation(buildMinimalExifJpeg(orientation, false))).toBe(orientation);
    }
  });

  it("returns 1 for non-JPEG bytes or JPEGs without EXIF", () => {
    expect(parseJpegExifOrientation(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(1);
    expect(parseJpegExifOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBe(1);
  });

  it("maps raw <-> display bijectively for all 8 orientations on a non-square image", () => {
    const rawSize = {width: 5, height: 3};

    for (const orientation of allOrientations) {
      const displaySize = displayDimensionsFromRaw(rawSize, orientation);
      expect(rawDimensionsFromDisplay(displaySize, orientation)).toEqual(rawSize);

      const seenDisplay = new Set<string>();
      for (let rx = 0; rx < rawSize.width; rx += 1) {
        for (let ry = 0; ry < rawSize.height; ry += 1) {
          const d = rawToDisplay({x: rx, y: ry}, rawSize, orientation);
          expect(d.x).toBeGreaterThanOrEqual(0);
          expect(d.x).toBeLessThan(displaySize.width);
          expect(d.y).toBeGreaterThanOrEqual(0);
          expect(d.y).toBeLessThan(displaySize.height);
          seenDisplay.add(`${d.x},${d.y}`);

          const back = displayToRaw(d, displaySize, orientation);
          expect(back).toEqual({x: rx, y: ry});
        }
      }
      expect(seenDisplay.size).toBe(rawSize.width * rawSize.height);
    }
  });

  it("matches exact expected corner coordinates for an asymmetric raw point (1, 0) in 4000x3000", () => {
    // Raw 4000x3000, point near top-left at raw (100, 20)
    const rawSize = {width: 4000, height: 3000};
    const rawPt = {x: 100, y: 20};

    const expectedDisplay: Record<ExifOrientation, {x: number; y: number; dw: number; dh: number}> =
      {
        1: {x: 100, y: 20, dw: 4000, dh: 3000}, // normal
        2: {x: 3899, y: 20, dw: 4000, dh: 3000}, // flip H
        3: {x: 3899, y: 2979, dw: 4000, dh: 3000}, // rotate 180
        4: {x: 100, y: 2979, dw: 4000, dh: 3000}, // flip V
        5: {x: 20, y: 100, dw: 3000, dh: 4000}, // transpose
        6: {x: 2979, y: 100, dw: 3000, dh: 4000}, // rotate 90 CW
        7: {x: 2979, y: 3899, dw: 3000, dh: 4000}, // transverse
        8: {x: 20, y: 3899, dw: 3000, dh: 4000} // rotate 270 CW (90 CCW)
      };

    for (const orientation of allOrientations) {
      const exp = expectedDisplay[orientation];
      const dispSize = displayDimensionsFromRaw(rawSize, orientation);
      expect(dispSize).toEqual({width: exp.dw, height: exp.dh});

      const dispPt = rawToDisplay(rawPt, rawSize, orientation);
      expect(dispPt).toEqual({x: exp.x, y: exp.y});

      const backRaw = displayToRaw(dispPt, dispSize, orientation);
      expect(backRaw).toEqual(rawPt);
    }
  });
});
