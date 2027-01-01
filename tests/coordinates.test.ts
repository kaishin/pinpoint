import {describe, expect, it} from "vitest";
import {
  areaFromPixel,
  canvasToImage,
  centerOnPixel,
  fitToViewport,
  imageToCanvas,
  imageToScreen,
  minZoomForImage,
  percentFromPixel,
  screenToImage,
  screenToImageClamped,
  zoomAtPoint
} from "../src/lib/coordinates";
import type {ImageSize, Viewport} from "../src/lib/types";

describe("coordinates: screen/canvas <-> image conversion", () => {
  const imageSize: ImageSize = {width: 1170, height: 2532};

  const viewports: ReadonlyArray<Viewport> = [
    {zoom: 0.25, offsetX: 40, offsetY: 18},
    {zoom: 0.5, offsetX: -120.5, offsetY: 85.25},
    {zoom: 1, offsetX: 0, offsetY: 0},
    {zoom: 2, offsetX: -500, offsetY: -900},
    {zoom: 7.5, offsetX: 13.3, offsetY: -42.7},
    {zoom: 32, offsetX: -4100, offsetY: -8200}
  ];

  const pixelRatios = [1, 1.25, 1.5, 2, 3];

  const samplePixels = [
    {x: 0, y: 0},
    {x: 1, y: 0},
    {x: 0, y: 1},
    {x: 584, y: 1310},
    {x: 1169, y: 0},
    {x: 0, y: 2531},
    {x: 1169, y: 2531}
  ];

  it("round-trips image -> screen -> image across zooms and offsets including edges", () => {
    for (const vp of viewports) {
      for (const px of samplePixels) {
        const screen = imageToScreen(px, vp);
        const back = screenToImage(screen.x, screen.y, vp, imageSize);
        expect(back).toEqual(px);
      }
    }
  });

  it("round-trips image -> canvas -> image across device pixel ratios", () => {
    for (const vp of viewports) {
      for (const dpr of pixelRatios) {
        for (const px of samplePixels) {
          const canvasPt = imageToCanvas(px, vp, dpr);
          const back = canvasToImage(canvasPt.x, canvasPt.y, vp, imageSize, dpr);
          expect(back).toEqual(px);
        }
      }
    }
  });

  it("handles exact pixel boundaries and rejects clicks outside the image", () => {
    const vp: Viewport = {zoom: 4, offsetX: 100, offsetY: 50};
    const size: ImageSize = {width: 10, height: 8};

    // Exact top-left edge inside pixel (0, 0)
    expect(screenToImage(100, 50, vp, size)).toEqual({x: 0, y: 0});
    // Just inside pixel (0, 0) right/bottom boundary
    expect(screenToImage(103.999, 53.999, vp, size)).toEqual({x: 0, y: 0});
    // Exact boundary into pixel (1, 1)
    expect(screenToImage(104, 54, vp, size)).toEqual({x: 1, y: 1});
    // Exact bottom-right pixel (9, 7)
    expect(screenToImage(100 + 9 * 4, 50 + 7 * 4, vp, size)).toEqual({x: 9, y: 7});
    expect(screenToImage(100 + 10 * 4 - 0.001, 50 + 8 * 4 - 0.001, vp, size)).toEqual({
      x: 9,
      y: 7
    });

    // Outside edges return null
    expect(screenToImage(99.999, 50, vp, size)).toBeNull();
    expect(screenToImage(100, 49.999, vp, size)).toBeNull();
    expect(screenToImage(100 + 10 * 4, 50, vp, size)).toBeNull();
    expect(screenToImage(100, 50 + 8 * 4, vp, size)).toBeNull();
    expect(screenToImage(-50, -50, vp, size)).toBeNull();
  });

  it("clamps outside positions when dragging pins", () => {
    const vp: Viewport = {zoom: 2, offsetX: 20, offsetY: 30};
    const size: ImageSize = {width: 50, height: 40};

    expect(screenToImageClamped(-100, -100, vp, size)).toEqual({x: 0, y: 0});
    expect(screenToImageClamped(5000, 5000, vp, size)).toEqual({x: 49, y: 39});
  });

  it("keeps the pixel under the pointer fixed during zoomAtPoint", () => {
    const vp: Viewport = {zoom: 1.5, offsetX: 45, offsetY: -30};
    const pointerX = 320;
    const pointerY = 240;

    const before = screenToImage(pointerX, pointerY, vp, imageSize);
    expect(before).not.toBeNull();

    const zoomed = zoomAtPoint(vp, pointerX, pointerY, 6);
    const after = screenToImage(pointerX, pointerY, zoomed, imageSize);
    expect(after).toEqual(before);
  });

  it("centers a pixel in the viewport via centerOnPixel", () => {
    const vp: Viewport = {zoom: 4, offsetX: 0, offsetY: 0};
    const stage: ImageSize = {width: 1000, height: 700};
    const target = {x: 200, y: 350};

    const centered = centerOnPixel(target, vp, stage);
    const screen = imageToScreen(target, centered);
    expect(screen.x).toBeCloseTo(500, 6);
    expect(screen.y).toBeCloseTo(350, 6);
  });

  it("fits large images into viewport while keeping small images at <= 100%", () => {
    const largeFit = fitToViewport({width: 4800, height: 3200}, {width: 1000, height: 700}, 20);
    expect(largeFit.zoom).toBeCloseTo(Math.min(960 / 4800, 660 / 3200), 6);

    const smallFit = fitToViewport({width: 200, height: 150}, {width: 1000, height: 700}, 20);
    expect(smallFit.zoom).toBe(1);
    expect(smallFit.offsetX).toBe(400);
    expect(smallFit.offsetY).toBe(275);
  });

  it("fits very tall screenshots (1200x26000) below 5% and sets lower zoom limit to min(5%, fitZoom)", () => {
    const tallImage: ImageSize = {width: 1200, height: 26000};
    const stage: ImageSize = {width: 744, height: 774};
    const padding = 32;

    const expectedFitZoom = (774 - 64) / 26000; // ~0.027307 (< 0.05)
    expect(expectedFitZoom).toBeLessThan(0.05);

    const minZoom = minZoomForImage(tallImage, stage, padding);
    expect(minZoom).toBeCloseTo(expectedFitZoom, 6);

    const fitted = fitToViewport(tallImage, stage, padding);
    expect(fitted.zoom).toBeCloseTo(expectedFitZoom, 6);
    expect(tallImage.height * fitted.zoom).toBeLessThanOrEqual(stage.height - padding * 2 + 1e-6);

    // Zooming out clamps to minZoom (fitZoom), not 5%
    const zoomedOut = zoomAtPoint(fitted, 372, 387, 0.001, minZoom);
    expect(zoomedOut.zoom).toBeCloseTo(minZoom, 6);

    // Normal images still have lower zoom limit of 5%
    expect(minZoomForImage({width: 800, height: 600}, stage, padding)).toBe(0.05);
  });

  it("computes percentages matching brief example and all nine area labels", () => {
    expect(percentFromPixel({x: 584, y: 1310}, {width: 1170, height: 2532})).toEqual({
      xPercent: 49.96,
      yPercent: 51.76
    });

    const size: ImageSize = {width: 300, height: 300};
    expect(areaFromPixel({x: 10, y: 10}, size)).toBe("top left");
    expect(areaFromPixel({x: 150, y: 10}, size)).toBe("top center");
    expect(areaFromPixel({x: 280, y: 10}, size)).toBe("top right");
    expect(areaFromPixel({x: 10, y: 150}, size)).toBe("middle left");
    expect(areaFromPixel({x: 150, y: 150}, size)).toBe("center");
    expect(areaFromPixel({x: 280, y: 150}, size)).toBe("middle right");
    expect(areaFromPixel({x: 10, y: 280}, size)).toBe("bottom left");
    expect(areaFromPixel({x: 150, y: 280}, size)).toBe("bottom center");
    expect(areaFromPixel({x: 280, y: 280}, size)).toBe("bottom right");
  });
});
