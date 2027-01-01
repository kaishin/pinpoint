import type {AnyComment, PinComment, TextComment} from "./types";

export type PinAnchor = Pick<PinComment, "x" | "y" | "color">;
export type TextAnchor = Pick<TextComment, "start" | "end">;

type CommentWith<A> = A extends PinAnchor ? PinComment : TextComment;

function anchorOf(input: PinAnchor | TextAnchor): PinAnchor | TextAnchor {
  return "start" in input
    ? {start: input.start, end: input.end}
    : {x: input.x, y: input.y, color: input.color};
}

/** An image or a document: anything that holds numbered comments. */
export interface CommentItemState<C extends AnyComment = AnyComment> {
  id: string;
  nextPinNumber: number;
  comments: C[];
}

export type ImagePinState = CommentItemState<PinComment>;

export function addPinComment<A extends PinAnchor | TextAnchor>(
  image: {id: string; nextPinNumber: number; comments: Array<CommentWith<A>>},
  input: A & {text: string; now?: string}
): {comment: CommentWith<A>; nextPinNumber: number; comments: Array<CommentWith<A>>} {
  const number = image.nextPinNumber;
  const timestamp = input.now ?? new Date().toISOString();
  const comment = {
    id: `${image.id}/c-${number}`,
    number,
    ...anchorOf(input),
    text: input.text.replace(/\r\n?/g, "\n"),
    createdAt: timestamp,
    updatedAt: timestamp
  } as CommentWith<A>;
  return {
    comment,
    nextPinNumber: number + 1,
    comments: [...image.comments, comment]
  };
}

export function removePinComment<C extends AnyComment>(
  comments: ReadonlyArray<C>,
  commentId: string
): {removed: C | null; comments: C[]} {
  const target = comments.find((c) => c.id === commentId) ?? null;
  if (!target) {
    return {removed: null, comments: [...comments]};
  }
  return {
    removed: {...target},
    comments: comments.filter((c) => c.id !== commentId)
  };
}

export function restorePinComment<C extends AnyComment>(
  comments: ReadonlyArray<C>,
  comment: C
): C[] {
  if (comments.some((c) => c.id === comment.id)) {
    return [...comments];
  }
  return [...comments, {...comment}].sort((a, b) => a.number - b.number);
}

/** `imageId` is the id of the image or document. Saved drafts use this name. */
interface DraftTarget {
  imageId: string;
  number: number;
}

export type DraftPinData = DraftTarget & PinAnchor;
export type DraftTextData = DraftTarget & TextAnchor;
export type DraftData = DraftPinData | DraftTextData;

export interface EditorFlushResult<C extends AnyComment = AnyComment> {
  action: "commit-draft" | "update-comment" | "drop-draft" | "noop";
  imageId: string | null;
  comment: C | null;
  nextPinNumber?: number;
  comments?: C[];
}

/**
 * Pure rule for auto-saving or dropping active editor text whenever the editor
 * closes for any reason other than Escape or Cancel.
 */
export function flushEditorState<C extends AnyComment>(input: {
  images: ReadonlyArray<CommentItemState<C>>;
  draftPin: DraftData | null;
  editingImageId: string | null;
  editingCommentId: string | null;
  editorText: string;
  now?: string;
}): EditorFlushResult<C> {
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
    const added = addPinComment(img as CommentItemState, {
      ...anchorOf(input.draftPin),
      text: normalized,
      now: input.now
    });
    return {
      action: "commit-draft",
      imageId: img.id,
      comment: added.comment as C,
      nextPinNumber: added.nextPinNumber,
      comments: added.comments as C[]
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
    const updatedComment: C = {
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
