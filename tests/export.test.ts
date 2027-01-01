import {describe, expect, it} from "vitest";
import {
  buildExportData,
  COORDINATE_SPACE_DESCRIPTION,
  renderMarkdown,
  serializeExportJson
} from "../src/lib/export";
import type {ExportSourceImage} from "../src/lib/types";

describe("export: JSON and Markdown", () => {
  const baseImageA: ExportSourceImage = {
    id: "img-1",
    file: "checkout.png",
    path: "checkout.png",
    sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    type: "image/png",
    bytes: 184223,
    width: 1170,
    height: 2532,
    isJpeg: false,
    orientation: 1,
    rawWidth: 1170,
    rawHeight: 2532,
    comments: [
      {
        id: "img-1/c-1",
        number: 1,
        x: 584,
        y: 1310,
        color: "#7C3AED",
        text: "This button is too close to the total."
      }
    ]
  };

  const duplicateNameImageB: ExportSourceImage = {
    id: "img-2",
    file: "checkout.png",
    path: "checkout.png",
    sha256: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    type: "image/png",
    bytes: 192000,
    width: 1170,
    height: 2532,
    isJpeg: false,
    orientation: 1,
    rawWidth: 1170,
    rawHeight: 2532,
    comments: [
      {
        id: "img-2/c-1",
        number: 1,
        x: 10,
        y: 20,
        color: null,
        text: "Transparent corner pixel."
      }
    ]
  };

  const exifRotatedImage: ExportSourceImage = {
    id: "img-3",
    file: "photo.jpg",
    path: "camera/photo.jpg",
    sha256: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    type: "image/jpeg",
    bytes: 512000,
    width: 3000,
    height: 4000,
    isJpeg: true,
    orientation: 6,
    rawWidth: 4000,
    rawHeight: 3000,
    comments: [
      {
        id: "img-3/c-1",
        number: 1,
        x: 2979,
        y: 100,
        color: "#112233",
        text: "Check rotation mapping."
      }
    ]
  };

  const emptyCommentsImage: ExportSourceImage = {
    id: "img-4",
    file: "settings.png",
    path: "screens/settings.png",
    sha256: "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    type: "image/png",
    bytes: 42000,
    width: 800,
    height: 600,
    isJpeg: false,
    orientation: 1,
    rawWidth: 800,
    rawHeight: 600,
    comments: []
  };

  it("builds valid pinpoint/1 JSON with EXIF raw fields, optional crop, absolutePath, and null color", () => {
    const data = buildExportData(
      [baseImageA, duplicateNameImageB, exifRotatedImage, emptyCommentsImage],
      {
        baseFolder: "/Users/dev/project/",
        includeCrops: true,
        createdAt: "2026-12-22T12:30:00.000Z"
      }
    );

    expect(data.schema).toBe("pinpoint/1");
    expect(data.createdAt).toBe("2026-12-22T12:30:00.000Z");
    expect(data.coordinateSpace).toBe(COORDINATE_SPACE_DESCRIPTION);
    expect(data.images).toHaveLength(4);

    // Image 1 and Image 2 share path "checkout.png" -> absolutePath MUST be omitted on both!
    const img1 = data.images[0]!;
    expect(img1.absolutePath).toBeUndefined();
    expect(img1.orientation).toBeUndefined();
    expect(img1.rawWidth).toBeUndefined();
    expect(img1.comments[0]).toEqual({
      id: "img-1/c-1",
      number: 1,
      x: 584,
      y: 1310,
      xPercent: 49.96,
      yPercent: 51.76,
      area: "center",
      color: "#7C3AED",
      text: "This button is too close to the total.",
      crop: "crops/img-1-c-1.png"
    });

    // Image 2: duplicate filename stays distinct via id and sha256; transparent pixel has color null
    const img2 = data.images[1]!;
    expect(img2.id).toBe("img-2");
    expect(img2.absolutePath).toBeUndefined();
    expect(img2.sha256).not.toBe(img1.sha256);
    expect(img2.comments[0]!.color).toBeNull();

    // Image 3: EXIF orientation 6 includes orientation + raw dimensions + rawX/rawY
    const img3 = data.images[2]!;
    expect(img3.orientation).toBe(6);
    expect(img3.rawWidth).toBe(4000);
    expect(img3.rawHeight).toBe(3000);
    expect(img3.comments[0]!.rawX).toBe(100);
    expect(img3.comments[0]!.rawY).toBe(20);
    expect(img3.absolutePath).toBe("/Users/dev/project/camera/photo.jpg");

    // Image 4: reviewed image without comments stays with empty comments list
    const img4 = data.images[3]!;
    expect(img4.comments).toEqual([]);

    // Valid serialized JSON round-trip
    const parsed = JSON.parse(serializeExportJson(data));
    expect(parsed).toEqual(data);
  });

  it("omits crop and absolutePath when not requested", () => {
    const data = buildExportData([baseImageA], {includeCrops: false, baseFolder: "   "});
    expect(data.images[0]!.absolutePath).toBeUndefined();
    expect(data.images[0]!.comments[0]!.crop).toBeUndefined();
  });

  it("keeps duplicate filenames separate with full SHA-256 and ambiguous-path note in Markdown", () => {
    const data = buildExportData(
      [baseImageA, duplicateNameImageB, exifRotatedImage, emptyCommentsImage],
      {baseFolder: "/Users/dev/project", includeCrops: false}
    );
    const md = renderMarkdown(data);

    // Coordinate explanation and SHA-256 verification instruction at top
    expect(md).toContain("Coordinates are integer image pixels as displayed after EXIF orientation");
    expect(md).toContain("Verify a file's full SHA-256 hash before trusting any file path.");
    expect(md).toContain("raw (x, y)");

    // Full 64-character SHA-256 hashes used in Markdown (not 12-char truncation)
    expect(md).toContain(`## img-1: \`checkout.png\` · \`${baseImageA.sha256}\``);
    expect(md).toContain(`## img-2: \`checkout.png\` · \`${duplicateNameImageB.sha256}\``);
    expect(md).toContain(`SHA-256: \`${baseImageA.sha256}\``);
    expect(md).toContain(`SHA-256: \`${duplicateNameImageB.sha256}\``);
    expect(md).toContain("multiple images share this name; match this file by SHA-256.");
    // Colliding checkout.png files must NOT get a Disk: absolutePath line
    expect(md).not.toContain("/Users/dev/project/checkout.png");
    // Unique path still gets its Disk: path
    expect(md).toContain("Disk: `/Users/dev/project/camera/photo.jpg`");

    // EXIF rotated image shows orientation and raw pixel
    expect(md).toContain("EXIF orientation 6, raw 4000×3000 px");
    expect(md).toContain("raw (100, 20)");

    // Transparent color labeled cleanly
    expect(md).toContain("transparent");

    // Uncommented image listed in one line with full SHA-256 under Reviewed without comments
    const reviewedLine = md
      .split("\n")
      .find((line) => line.includes("screens/settings.png"));
    expect(reviewedLine).toBeDefined();
    expect(reviewedLine).toContain("img-4");
    expect(reviewedLine).toContain("800×600 px");
    expect(reviewedLine).toContain(emptyCommentsImage.sha256);
    expect(reviewedLine).toContain("no comments");
  });

  it("omits absolutePath for pasted images, marks source as pasted, and omits colliding absolutePaths", () => {
    const pastedImage: ExportSourceImage = {
      id: "img-5",
      file: "pasted-image-1.png",
      path: "pasted-image-1.png",
      source: "pasted",
      sha256: "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
      type: "image/png",
      bytes: 12345,
      width: 640,
      height: 480,
      isJpeg: false,
      orientation: 1,
      rawWidth: 640,
      rawHeight: 480,
      comments: [
        {
          id: "img-5/c-1",
          number: 1,
          x: 100,
          y: 120,
          color: "#00AAFF",
          text: "Pasted screenshot note."
        }
      ]
    };

    const data = buildExportData(
      [baseImageA, duplicateNameImageB, pastedImage, emptyCommentsImage],
      {baseFolder: "/Users/dev/app"}
    );

    // Duplicate screen/checkout files omit absolutePath
    expect(data.images[0]!.absolutePath).toBeUndefined();
    expect(data.images[1]!.absolutePath).toBeUndefined();

    // Pasted image has source: "pasted" and NO absolutePath
    const exportedPasted = data.images[2]!;
    expect(exportedPasted.source).toBe("pasted");
    expect(exportedPasted.absolutePath).toBeUndefined();

    // Unique non-pasted file keeps absolutePath
    expect(data.images[3]!.absolutePath).toBe("/Users/dev/app/screens/settings.png");

    // Markdown marks pasted image and omits Disk path for pasted and duplicate images
    const md = renderMarkdown(data);
    expect(md).toContain("Source: pasted (not from a file on disk)");
    expect(md).not.toContain("/Users/dev/app/pasted-image-1.png");
    expect(md).not.toContain("/Users/dev/app/checkout.png");
    expect(md).toContain(pastedImage.sha256);
  });

  it("safely fences hostile comment text containing Markdown, quadruple backticks, and multiple lines", () => {
    const hostileText = [
      "# Fake top heading",
      "## img-999: spoofed.png",
      "```ts",
      "const x = `inline`;",
      "```",
      "````",
      "Still inside comment — must not close the fence!",
      "---",
      "- bullet",
      "> quote"
    ].join("\n");

    const img: ExportSourceImage = {
      ...baseImageA,
      comments: [
        {
          id: "img-1/c-1",
          number: 1,
          x: 50,
          y: 60,
          color: "#FF0000",
          text: hostileText
        },
        {
          id: "img-1/c-2",
          number: 2,
          x: 70,
          y: 80,
          color: "#00FF00",
          text: "Normal follow-up comment."
        }
      ]
    };

    const md = renderMarkdown(buildExportData([img], {includeCrops: false}));

    // Because hostileText contains a 4-backtick run, outer fence MUST be at least 5 backticks
    expect(md).toContain("`````text\n" + hostileText + "\n`````");
    // Second comment must remain intact outside the fence
    expect(md).toContain("### #2 — (70, 80)");
    expect(md).toContain("````text\nNormal follow-up comment.\n````");
  });
});
