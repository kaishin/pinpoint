import {areaFromPixel, percentFromPixel} from "./coordinates";
import {displayToRaw} from "./exif";
import type {
  AnnotationExport,
  ExportComment,
  ExportDocument,
  ExportImage,
  ExportSourceDocument,
  ExportSourceImage
} from "./types";

export const COORDINATE_SPACE_DESCRIPTION =
  "Image pixels as displayed, after EXIF orientation. Origin top left, x right, y down." as const;

export const TEXT_POSITIONS_DESCRIPTION =
  "Lines and columns in the Markdown file start at 1. Columns count UTF-16 units. The end is just after the last character." as const;

export interface BuildExportOptions {
  documents?: ReadonlyArray<ExportSourceDocument>;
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
  const documents = options.documents ?? [];
  const createdAt = options.createdAt ?? new Date().toISOString();

  // Compute candidate absolute paths for non-pasted files and detect collisions
  const candidatePaths = new Map<string, string>();
  const absolutePathCounts = new Map<string, number>();
  for (const img of [...images, ...documents]) {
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

  const uniqueAbsolutePath = (id: string): string | undefined => {
    const abs = candidatePaths.get(id);
    return abs !== undefined && absolutePathCounts.get(abs) === 1 ? abs : undefined;
  };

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
      const abs = uniqueAbsolutePath(img.id);
      if (abs !== undefined) {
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

  const exportedDocuments = documents.map((doc): ExportDocument => {
    const abs = uniqueAbsolutePath(doc.id);
    return {
      id: doc.id,
      file: doc.file,
      path: doc.path,
      ...(abs !== undefined ? {absolutePath: abs} : {}),
      ...(doc.source === "pasted" ? {source: "pasted"} : {}),
      sha256: doc.sha256,
      type: doc.type,
      bytes: doc.bytes,
      lines: doc.parsed.lineCount,
      comments: [...doc.comments]
        .sort((a, b) => a.number - b.number)
        .map((comment) => ({
          id: comment.id,
          number: comment.number,
          quote: doc.parsed.quote(comment),
          ...doc.parsed.sourceRange(comment),
          text: comment.text
        }))
    };
  });

  return {
    schema: "pinpoint/1",
    createdAt,
    coordinateSpace: COORDINATE_SPACE_DESCRIPTION,
    images: exportedImages,
    ...(exportedDocuments.length > 0
      ? {textPositions: TEXT_POSITIONS_DESCRIPTION, documents: exportedDocuments}
      : {})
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
 * Wrap arbitrary multi-line text, such as a comment, in a CommonMark fenced block
 * whose fence is strictly longer than any backtick sequence inside it.
 */
function fencedText(text: string, language = "text"): string {
  const normalized = text.replace(/\r\n?/g, "\n");
  const fenceLen = Math.max(4, longestBacktickRun(normalized) + 1);
  const fence = "`".repeat(fenceLen);
  return `${fence}${language}\n${normalized}\n${fence}`;
}

export function renderMarkdown(data: AnnotationExport): string {
  const hasAnyExifRotation = data.images.some(
    (img) => img.orientation !== undefined && img.orientation !== 1
  );

  const documents = data.documents ?? [];

  const pathCounts = new Map<string, number>();
  for (const img of data.images) {
    pathCounts.set(img.path, (pathCounts.get(img.path) ?? 0) + 1);
  }

  const lines: string[] = [];
  lines.push("# Pinpoint annotations");
  lines.push("");

  const introSentences = [
    ...(data.images.length > 0 || documents.length === 0
      ? [
          "Coordinates are integer image pixels as displayed after EXIF orientation, with origin `(0, 0)` at the top-left corner, `x` increasing right, and `y` increasing down."
        ]
      : []),
    ...(documents.length > 0
      ? [
          "Positions in documents are `line:column` in the Markdown source, starting at 1, and the end is just after the last character. The passage that the comment is about is in the fenced `markdown` block."
        ]
      : []),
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
      lines.push(fencedText(comment.text));
    }
  }

  for (const doc of documents) {
    if (doc.comments.length === 0) {
      continue;
    }
    lines.push("", `## ${doc.id}: ${inlineCode(doc.path)}`, "");
    lines.push(
      [
        `File: ${inlineCode(doc.path)}`,
        ...(doc.source === "pasted" ? ["Source: pasted (not from a file on disk)"] : []),
        ...(doc.absolutePath ? [`Disk: ${inlineCode(doc.absolutePath)}`] : []),
        `Lines: ${doc.lines}`,
        `SHA-256: ${inlineCode(doc.sha256)}`
      ].join(" · ")
    );
    for (const comment of doc.comments) {
      const where =
        comment.startLine === comment.endLine
          ? `line ${comment.startLine}`
          : `lines ${comment.startLine}–${comment.endLine}`;
      const exact = `${comment.startLine}:${comment.startColumn}–${comment.endLine}:${comment.endColumn}`;
      lines.push("", `### #${comment.number} — ${where} · ${exact}`, "");
      lines.push("On this passage:", "", fencedText(comment.source, "markdown"), "");
      lines.push("Comment:", "", fencedText(comment.text));
    }
  }

  const documentsWithoutComments = documents.filter((doc) => doc.comments.length === 0);
  if (withoutComments.length > 0 || documentsWithoutComments.length > 0) {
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
    for (const doc of documentsWithoutComments) {
      const disk = doc.absolutePath ? `, disk ${inlineCode(doc.absolutePath)}` : "";
      lines.push(
        `- ${doc.id}: ${inlineCode(doc.path)} (${doc.lines} lines, sha256 ${inlineCode(doc.sha256)}${disk}) — no comments`
      );
    }
  }

  if (data.images.length === 0 && documents.length === 0) {
    lines.push("");
    lines.push("No images.");
  }

  return `${lines.join("\n")}\n`;
}
