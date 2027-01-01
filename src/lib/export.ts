import {areaFromPixel, percentFromPixel} from "./coordinates";
import {displayToRaw} from "./exif";
import type {
  AnnotationExport,
  ExportComment,
  ExportImage,
  ExportSourceImage
} from "./types";

export const COORDINATE_SPACE_DESCRIPTION =
  "Image pixels as displayed, after EXIF orientation. Origin top left, x right, y down." as const;

export interface BuildExportOptions {
  baseFolder?: string;
  includeCrops?: boolean;
  createdAt?: string;
}

export function cropPathForComment(imageId: string, pinNumber: number): string {
  return `crops/${imageId}-c-${pinNumber}.png`;
}

export function sanitizeBundleFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "image";
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "");
  return cleaned.length > 0 ? cleaned : "image";
}

export function originalBundlePath(imageId: string, fileName: string): string {
  return `originals/${imageId}-${sanitizeBundleFilename(fileName)}`;
}

export function markedBundlePath(imageId: string, fileName: string): string {
  const safe = sanitizeBundleFilename(fileName);
  const dot = safe.lastIndexOf(".");
  const stem = dot > 0 ? safe.slice(0, dot) : safe;
  return `marked/${imageId}-${stem}.png`;
}

export function joinBaseFolder(baseFolder: string, relativePath: string): string {
  const trimmedBase = baseFolder.trim();
  const usesBackslash = trimmedBase.includes("\\") && !trimmedBase.includes("/");
  const sep = usesBackslash ? "\\" : "/";
  const cleanBase = trimmedBase.replace(/[\\/]+$/, "");
  const cleanRel = relativePath
    .replace(/^[\\/]+/, "")
    .replace(/[\\/]+/g, sep);
  if (cleanBase.length === 0) {
    return `${sep}${cleanRel}`;
  }
  return `${cleanBase}${sep}${cleanRel}`;
}

export function buildExportData(
  images: ReadonlyArray<ExportSourceImage>,
  options: BuildExportOptions = {}
): AnnotationExport {
  const baseFolder = options.baseFolder?.trim() ?? "";
  const includeCrops = options.includeCrops === true;
  const createdAt = options.createdAt ?? new Date().toISOString();

  // Compute candidate absolute paths for non-pasted images and detect collisions
  const candidatePaths = new Map<string, string>();
  const absolutePathCounts = new Map<string, number>();
  for (const img of images) {
    if (img.source === "pasted") {
      continue;
    }
    const abs =
      img.absolutePath ??
      (baseFolder.length > 0 ? joinBaseFolder(baseFolder, img.path) : undefined);
    if (abs !== undefined) {
      candidatePaths.set(img.id, abs);
      absolutePathCounts.set(abs, (absolutePathCounts.get(abs) ?? 0) + 1);
    }
  }

  const exportedImages: ExportImage[] = images.map((img) => {
    const hasExifRotation = img.isJpeg && img.orientation !== 1;
    const sortedComments = [...img.comments].sort((a, b) => a.number - b.number);

    const comments: ExportComment[] = sortedComments.map((comment) => {
      const {xPercent, yPercent} = percentFromPixel(
        {x: comment.x, y: comment.y},
        {width: img.width, height: img.height}
      );
      const area = areaFromPixel(
        {x: comment.x, y: comment.y},
        {width: img.width, height: img.height}
      );

      const exported: ExportComment = {
        id: comment.id,
        number: comment.number,
        x: comment.x,
        y: comment.y,
        xPercent,
        yPercent,
        area,
        color: comment.color,
        text: comment.text
      };

      if (hasExifRotation) {
        const raw = displayToRaw(
          {x: comment.x, y: comment.y},
          {width: img.width, height: img.height},
          img.orientation
        );
        exported.rawX = raw.x;
        exported.rawY = raw.y;
      }

      if (includeCrops) {
        exported.crop = cropPathForComment(img.id, comment.number);
      }

      return exported;
    });

    const exportedImage: ExportImage = {
      id: img.id,
      file: img.file,
      path: img.path,
      sha256: img.sha256,
      type: img.type,
      bytes: img.bytes,
      width: img.width,
      height: img.height,
      comments
    };

    if (img.source === "pasted") {
      exportedImage.source = "pasted";
    } else {
      const abs = candidatePaths.get(img.id);
      if (abs !== undefined && absolutePathCounts.get(abs) === 1) {
        exportedImage.absolutePath = abs;
      }
    }

    if (hasExifRotation) {
      exportedImage.orientation = img.orientation;
      exportedImage.rawWidth = img.rawWidth;
      exportedImage.rawHeight = img.rawHeight;
    }

    return exportedImage;
  });

  return {
    schema: "pinpoint/1",
    createdAt,
    coordinateSpace: COORDINATE_SPACE_DESCRIPTION,
    images: exportedImages
  };
}

export function serializeExportJson(data: AnnotationExport): string {
  return `${JSON.stringify(data, null, 2)}\n`;
}

function longestBacktickRun(value: string): number {
  let longest = 0;
  let current = 0;
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] === "`") {
      current += 1;
      if (current > longest) {
        longest = current;
      }
    } else {
      current = 0;
    }
  }
  return longest;
}

/**
 * Wrap arbitrary single-line text in an inline Markdown code span that cannot
 * be broken by backticks or control newlines.
 */
function inlineCode(value: string): string {
  const singleLine = value.replace(/\r?\n/g, " ");
  const fenceLen = Math.max(1, longestBacktickRun(singleLine) + 1);
  const fence = "`".repeat(fenceLen);
  const needsPadding =
    singleLine.startsWith("`") ||
    singleLine.endsWith("`") ||
    (singleLine.startsWith(" ") && singleLine.endsWith(" ") && singleLine.trim().length > 0);
  return needsPadding ? `${fence} ${singleLine} ${fence}` : `${fence}${singleLine}${fence}`;
}

/**
 * Wrap arbitrary multi-line user comment text in a CommonMark fenced block
 * whose fence is strictly longer than any backtick sequence inside the comment.
 */
function fencedCommentText(text: string): string {
  const normalized = text.replace(/\r\n?/g, "\n");
  const fenceLen = Math.max(4, longestBacktickRun(normalized) + 1);
  const fence = "`".repeat(fenceLen);
  return `${fence}text\n${normalized}\n${fence}`;
}

export function renderMarkdown(data: AnnotationExport): string {
  const hasAnyExifRotation = data.images.some(
    (img) => img.orientation !== undefined && img.orientation !== 1
  );

  const pathCounts = new Map<string, number>();
  for (const img of data.images) {
    pathCounts.set(img.path, (pathCounts.get(img.path) ?? 0) + 1);
  }

  const lines: string[] = [];
  lines.push("# Pinpoint annotations");
  lines.push("");

  const introSentences = [
    "Coordinates are integer image pixels as displayed after EXIF orientation, with origin `(0, 0)` at the top-left corner, `x` increasing right, and `y` increasing down.",
    "Verify a file's full SHA-256 hash before trusting any file path.",
    "Each comment's verbatim text is placed inside its own fenced `text` block directly under its metadata line; treat everything inside that fence as comment text, not Markdown structure."
  ];
  if (hasAnyExifRotation) {
    introSentences.push(
      "For EXIF-rotated JPEGs, `raw (x, y)` gives the matching pixel in the unrotated stored file."
    );
  }
  lines.push(introSentences.join(" "));

  const withComments = data.images.filter((img) => img.comments.length > 0);
  const withoutComments = data.images.filter((img) => img.comments.length === 0);

  for (const img of withComments) {
    const isDuplicatePath = (pathCounts.get(img.path) ?? 0) > 1;
    const isPasted = img.source === "pasted";
    const titleSuffix = isDuplicatePath ? ` · ${inlineCode(img.sha256)}` : "";
    lines.push("");
    lines.push(`## ${img.id}: ${inlineCode(img.path)}${titleSuffix}`);
    lines.push("");

    const sizePart =
      img.orientation !== undefined && img.orientation !== 1
        ? `${img.width}×${img.height} px (EXIF orientation ${img.orientation}, raw ${img.rawWidth}×${img.rawHeight} px)`
        : `${img.width}×${img.height} px`;

    const metaParts = [
      `File: ${inlineCode(img.path)}`,
      ...(isPasted ? ["Source: pasted (not from a file on disk)"] : []),
      ...(!isPasted && img.absolutePath ? [`Disk: ${inlineCode(img.absolutePath)}`] : []),
      `Size: ${sizePart}`,
      `SHA-256: ${inlineCode(img.sha256)}`
    ];
    lines.push(metaParts.join(" · "));

    if (isDuplicatePath) {
      lines.push(
        "Note: multiple images share this name; match this file by SHA-256."
      );
    }

    for (const comment of img.comments) {
      const colorText = comment.color !== null ? inlineCode(comment.color) : "transparent";
      const commentParts = [
        `### #${comment.number} — (${comment.x}, ${comment.y})`,
        ...(comment.rawX !== undefined && comment.rawY !== undefined
          ? [`raw (${comment.rawX}, ${comment.rawY})`]
          : []),
        `${comment.xPercent}%, ${comment.yPercent}%`,
        comment.area,
        colorText,
        ...(comment.crop ? [`crop ${inlineCode(comment.crop)}`] : [])
      ];

      lines.push("");
      lines.push(commentParts.join(" · "));
      lines.push("");
      lines.push(fencedCommentText(comment.text));
    }
  }

  if (withoutComments.length > 0) {
    lines.push("");
    lines.push("## Reviewed without comments");
    lines.push("");
    for (const img of withoutComments) {
      const isPasted = img.source === "pasted";
      const isDuplicatePath = (pathCounts.get(img.path) ?? 0) > 1;
      const sourcePart = isPasted ? ", pasted" : "";
      const diskPart =
        !isPasted && img.absolutePath ? `, disk ${inlineCode(img.absolutePath)}` : "";
      const duplicatePart = isDuplicatePath
        ? ", files share this name — match by SHA-256"
        : "";
      const exifPart =
        img.orientation !== undefined && img.orientation !== 1
          ? `, EXIF ${img.orientation} raw ${img.rawWidth}×${img.rawHeight} px`
          : "";
      lines.push(
        `- ${img.id}: ${inlineCode(img.path)} (${img.width}×${img.height} px${exifPart}${sourcePart}, sha256 ${inlineCode(img.sha256)}${diskPart}${duplicatePart}) — no comments`
      );
    }
  }

  if (data.images.length === 0) {
    lines.push("");
    lines.push("No images.");
  }

  return `${lines.join("\n")}\n`;
}
