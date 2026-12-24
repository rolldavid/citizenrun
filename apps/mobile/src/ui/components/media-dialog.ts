import type { Breakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

// The size of C-Dialog's frame for a picture and what is said beside it: the post, and Create.

/** Four wide by five high: the shape of the picture's side. */
export const MEDIA_RATIO = 4 / 5;
/** The frame is at most this share of the window's height. */
export const MEDIA_SHARE = 0.9;

export type MediaDialogSize = {
  width: number;
  /** Null where the frame is as tall as what it holds, up to `maxHeight`. */
  height: number | null;
  maxHeight: number;
};

/**
 * At expanded, a 4:5 picture at the frame's full height and a pane beside it, so no side is wider
 * than what it holds. Below that the two are stacked in a frame of one width.
 */
export function mediaDialogSize({
  breakpoint,
  width,
  height,
}: {
  breakpoint: Breakpoint;
  width: number;
  height: number;
}): MediaDialogSize {
  const maxHeight = Math.round(height * MEDIA_SHARE);
  if (breakpoint !== 'expanded') {
    return { width: Math.min(size.studioMediumMax, width - 2 * space.x6), height: null, maxHeight };
  }
  const tall = Math.min(maxHeight, size.studioMaxHeight);
  // In a window that is wide enough by a little only, the picture gives way before the pane does.
  const widest = width - 2 * space.x6 - size.messagesList;
  return {
    width: Math.min(Math.round(tall * MEDIA_RATIO), widest) + size.messagesList,
    height: tall,
    maxHeight: tall,
  };
}
