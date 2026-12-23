import type { SlideRatio } from '@citizenrun/shared/slide';

import type { PostStudio } from '@/features/post/view-models/create.types';
import { MEDIA_RATIO, mediaDialogSize } from '@/ui/components/media-dialog';
import type { Breakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

// Where the parts of the post studio stand, as numbers: no view, no hook.

/** What the canvas keeps clear above and below it in the stage of a dialog. */
const STAGE_AIR = 60;
/** The preview's share of a phone's width: the slides beside it show at the edges. */
const PEEK_SHARE = 0.64;

type Size = { width: number; height: number };

export type StudioLayout = {
  mode: Breakpoint;
  /** The dialog's size; its height is null where it is as tall as what it holds. Null on a phone. */
  dialog: { width: number; height: number | null } | null;
  /** The ground the canvas stands on. */
  stage: Size;
  /** The slide, at the post's shape. */
  canvas: Size;
  /** The height of the tools under the stage of a stacked dialog; 0 elsewhere. */
  dock: number;
};

export type StudioRoom = {
  breakpoint: Breakpoint;
  width: number;
  height: number;
  /** What the status bar and the home indicator take of a phone's height. */
  insets: { top: number; bottom: number };
};

/** How tall a slide of a width is. */
export function slideHeight(width: number, ratio: SlideRatio): number {
  return Math.round(ratio === 'square' ? width : width / MEDIA_RATIO);
}

/** The stage, the canvas and the tools of one stage of the studio in the room there is. */
export function studioLayout(
  room: StudioRoom,
  stage: PostStudio['stage'],
  ratio: SlideRatio,
): StudioLayout {
  const canvasOf = (width: number): Size => {
    const across = Math.max(Math.floor(width), 0);
    return { width: across, height: slideHeight(across, ratio) };
  };
  switch (room.breakpoint) {
    case 'expanded': {
      const frame = mediaDialogSize(room);
      const dialog = { width: frame.width, height: frame.maxHeight };
      const stageWidth = dialog.width - size.messagesList;
      return {
        mode: 'expanded',
        dialog,
        stage: { width: stageWidth, height: dialog.height },
        canvas: canvasOf(
          Math.min(
            size.feedColumn,
            stageWidth - 2 * space.x6,
            (dialog.height - STAGE_AIR) * MEDIA_RATIO,
          ),
        ),
        dock: 0,
      };
    }
    case 'medium': {
      const { width, maxHeight } = mediaDialogSize(room);
      const dock = stage === 'details' ? size.studioDockDetails : size.studioDock;
      const widest = width - 2 * space.x6;
      const height = Math.min(
        maxHeight,
        Math.round(size.studioHeader + widest / MEDIA_RATIO + 2 * space.x6 + dock),
      );
      const stageHeight = Math.max(height - size.studioHeader - dock, 0);
      return {
        mode: 'medium',
        dialog: { width, height: stage === 'start' ? null : height },
        stage: { width, height: stageHeight },
        canvas: canvasOf(
          Math.min(size.feedColumn, widest, (stageHeight - 2 * space.x6) * MEDIA_RATIO),
        ),
        dock,
      };
    }
    case 'compact': {
      const { top, bottom } = room.insets;
      const free = room.height - top - bottom - size.appBar - size.studioDockCompact;
      const stageHeight = Math.max(Math.min(room.width / MEDIA_RATIO, free), 0);
      const across =
        stage === 'details'
          ? Math.round(room.width * PEEK_SHARE)
          : Math.min(room.width, stageHeight * MEDIA_RATIO);
      return {
        mode: 'compact',
        dialog: null,
        stage: { width: room.width, height: Math.round(stageHeight) },
        canvas: canvasOf(across),
        dock: 0,
      };
    }
  }
}
