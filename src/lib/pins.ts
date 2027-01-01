import type {PinComment} from "./types";

export interface ImagePinState {
  id: string;
  nextPinNumber: number;
  comments: PinComment[];
}

export function addPinComment(
  image: ImagePinState,
  input: {x: number; y: number; color: string | null; text: string; now?: string}
): {comment: PinComment; nextPinNumber: number; comments: PinComment[]} {
  const number = image.nextPinNumber;
  const timestamp = input.now ?? new Date().toISOString();
  const comment: PinComment = {
    id: `${image.id}/c-${number}`,
    number,
    x: input.x,
    y: input.y,
    color: input.color,
    text: input.text.replace(/\r\n?/g, "\n"),
    createdAt: timestamp,
    updatedAt: timestamp
  };
  return {
    comment,
    nextPinNumber: number + 1,
    comments: [...image.comments, comment]
  };
}

export function removePinComment(
  comments: ReadonlyArray<PinComment>,
  commentId: string
): {removed: PinComment | null; comments: PinComment[]} {
  const target = comments.find((c) => c.id === commentId) ?? null;
  if (!target) {
    return {removed: null, comments: [...comments]};
  }
  return {
    removed: {...target},
    comments: comments.filter((c) => c.id !== commentId)
  };
}

export function restorePinComment(
  comments: ReadonlyArray<PinComment>,
  comment: PinComment
): PinComment[] {
  if (comments.some((c) => c.id === comment.id)) {
    return [...comments];
  }
  return [...comments, {...comment}].sort((a, b) => a.number - b.number);
}

export interface DraftPinData {
  imageId: string;
  number: number;
  x: number;
  y: number;
  color: string | null;
}

export interface EditorFlushResult {
  action: "commit-draft" | "update-comment" | "drop-draft" | "noop";
  imageId: string | null;
  comment: PinComment | null;
  nextPinNumber?: number;
  comments?: PinComment[];
}

/**
 * Pure rule for auto-saving or dropping active editor text whenever the editor
 * closes for any reason other than Escape or Cancel.
 */
export function flushEditorState(input: {
  images: ReadonlyArray<ImagePinState>;
  draftPin: DraftPinData | null;
  editingImageId: string | null;
  editingCommentId: string | null;
  editorText: string;
  now?: string;
}): EditorFlushResult {
  const normalized = input.editorText.replace(/\r\n?/g, "\n");
  const hasText = normalized.trim().length > 0;

  if (input.draftPin) {
    if (!hasText) {
      return {action: "drop-draft", imageId: input.draftPin.imageId, comment: null};
    }
    const img = input.images.find((i) => i.id === input.draftPin!.imageId);
    if (!img) {
      return {action: "drop-draft", imageId: null, comment: null};
    }
    const added = addPinComment(img, {
      x: input.draftPin.x,
      y: input.draftPin.y,
      color: input.draftPin.color,
      text: normalized,
      now: input.now
    });
    return {
      action: "commit-draft",
      imageId: img.id,
      comment: added.comment,
      nextPinNumber: added.nextPinNumber,
      comments: added.comments
    };
  }

  if (input.editingCommentId && input.editingImageId) {
    const img = input.images.find((i) => i.id === input.editingImageId);
    const target = img?.comments.find((c) => c.id === input.editingCommentId);
    if (!img || !target || !hasText) {
      return {action: "noop", imageId: img?.id ?? null, comment: null};
    }
    if (target.text === normalized) {
      return {action: "noop", imageId: img.id, comment: target};
    }
    const updatedComment: PinComment = {
      ...target,
      text: normalized,
      updatedAt: input.now ?? new Date().toISOString()
    };
    const nextComments = img.comments.map((c) =>
      c.id === target.id ? updatedComment : c
    );
    return {
      action: "update-comment",
      imageId: img.id,
      comment: updatedComment,
      comments: nextComments
    };
  }

  return {action: "noop", imageId: null, comment: null};
}
