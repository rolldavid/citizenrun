import { MEDIA_RATIO, mediaDialogSize } from '@/ui/components/media-dialog';
import type { Layout } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

// How tall the dialog of Create is, on its own: the frame that waits for the studio needs nothing
// else of where its parts stand, and is there on every page.

/** A dialog whose tools stand under the slide: as tall as a whole slide and they need, if it may be. */
export function stackedHeight(width: number, most: number): number {
  const slide = (width - 2 * space.x6) / MEDIA_RATIO;
  return Math.min(most, Math.round(size.studioHeader + slide + 2 * space.x6 + size.studioDock));
}

/** The height of the dialog in a window: the same at every stage, and while the studio loads. */
export function dialogHeight(window: Pick<Layout, 'breakpoint' | 'width' | 'height'>): number {
  const { width, maxHeight } = mediaDialogSize(window);
  return window.breakpoint === 'expanded' ? maxHeight : stackedHeight(width, maxHeight);
}
