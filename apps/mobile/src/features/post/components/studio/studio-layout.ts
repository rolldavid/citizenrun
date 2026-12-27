import type { SlideRatio } from '@citizenrun/shared/slide';

import type { PostStudio } from '@/features/post/view-models/create.types';
import { MEDIA_RATIO, mediaDialogSize } from '@/ui/components/media-dialog';
import type { Breakpoint, Layout } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import { stackedHeight } from '../dialog-height';

// Where the parts of the post studio stand, as numbers: no view, no hook.

/** What the strip of the slides takes under the canvas: a thumbnail and the air round it. */
export const STRIP_ROOM = slideHeight(size.stripThumb.pane, 'portrait') + 2 * space.x3;
/** What the canvas keeps clear above and below it in the stage of a dialog. */
const STAGE_AIR = 2 * space.x6;
/** Under this height the slides stand in the pane, and the canvas has the height to itself. */
const LOW = 560;
/** The least room under the canvas on a phone: two rows of tools and the air round them. */
const DOCK = 2 * size.target + 3 * space.x2;
/** What the details keep under the preview on a phone: the caption, the tags and the author. */
const WORDS = 424;
/** The most of a phone's width the preview takes, and the least it is worth a place of its own. */
const PREVIEW = { share: 0.66, least: 180 } as const;

type Size = { width: number; height: number };
/** A slide in the studio's own points: where it stands, and how wide it is. */
export type SlidePlace = { x: number; y: number; width: number; height: number };

export type StudioLayout = {
  /** 'expanded': the tools beside the slide. Else they stand under it, in a dialog or on a phone. */
  mode: Breakpoint;
  /** The dialog's size. Null on a phone. */
  dialog: Size | null;
  /** The ground the canvas stands on. */
  stage: Size;
  /** The slide, at the post's shape. */
  canvas: Size;
  /** Where the slide stands, so that it can move there from the place it had on another stage. */
  place: SlidePlace;
  /** What stays clear between a phone's bar and the slide, and again under the slide. */
  lead: number;
  /** Where the slides of the post stand in order: under the slide, or in the pane of a low window. */
  strip: 'stage' | 'pane';
  /** The height of the tools under the stage of a stacked dialog; 0 elsewhere. */
  dock: number;
  /** Where a phone's details have the preview: over the caption, or beside it where that is low. */
  preview: 'over' | 'beside';
};

export type StudioRoom = {
  breakpoint: Breakpoint;
  width: number;
  height: number;
  /** What the status bar and the home indicator take of a phone's height. */
  insets: { top: number; bottom: number };
};

/**
 * The room the studio has. A dialog is measured from the window. A screen is as wide as the column
 * of a feed, which is less than the window of a phone that was turned on its side, and under the
 * air a screen of that width begins with. Either keeps the frame it has when the window changes.
 */
export function studioRoom(
  window: Pick<Layout, 'breakpoint' | 'width' | 'height' | 'feedColumnWidth'>,
  inDialog: boolean,
  insets: StudioRoom['insets'],
): StudioRoom {
  const { width, height } = window;
  if (inDialog) {
    const breakpoint = window.breakpoint === 'compact' ? 'medium' : window.breakpoint;
    return { breakpoint, width, height, insets };
  }
  const air = window.breakpoint === 'compact' ? 0 : space.x6;
  return {
    breakpoint: 'compact',
    width: Math.min(width, window.feedColumnWidth),
    height: height - air,
    insets,
  };
}

/** How tall a slide of a width is. */
export function slideHeight(width: number, ratio: SlideRatio): number {
  return Math.round(ratio === 'square' ? width : width / MEDIA_RATIO);
}

type Beside = { stage: Size; across: number; strip: StudioLayout['strip'] };

/** A pane of tools and, beside it, the stage and the slides under it. */
function besideIn(frame: Size): Beside {
  const strip = frame.height < LOW ? 'pane' : 'stage';
  const stage = {
    width: Math.max(frame.width - size.messagesList, 0),
    height: frame.height - (strip === 'stage' ? STRIP_ROOM : 0),
  };
  return {
    strip,
    stage,
    across: Math.min(
      size.feedColumn,
      stage.width - 2 * space.x6,
      (stage.height - STAGE_AIR) * MEDIA_RATIO,
    ),
  };
}

/** A canvas in the middle of a stage that begins `top` under the studio's upper edge. */
function placeIn(stage: Size, canvas: Size, top: number): SlidePlace {
  return {
    x: Math.round((stage.width - canvas.width) / 2),
    y: top + Math.round((stage.height - canvas.height) / 2),
    ...canvas,
  };
}

/**
 * The stage, the canvas and the tools of one stage of the studio in the room there is. Below
 * expanded the tools stand under the slide, and beside it where that makes the slide larger, as on
 * a phone held sideways.
 */
export function studioLayout(
  room: StudioRoom,
  stage: PostStudio['stage'],
  ratio: SlideRatio,
): StudioLayout {
  const canvasOf = (width: number): Size => {
    const across = Math.max(Math.floor(width), 0);
    return { width: across, height: slideHeight(across, ratio) };
  };
  const besideLayout = (beside: Beside, dialog: Size | null): StudioLayout => {
    const canvas = canvasOf(beside.across);
    return {
      mode: 'expanded',
      dialog,
      stage: beside.stage,
      canvas,
      place: placeIn(beside.stage, canvas, 0),
      lead: 0,
      strip: beside.strip,
      dock: 0,
      preview: 'beside',
    };
  };
  switch (room.breakpoint) {
    case 'expanded': {
      const frame = mediaDialogSize(room);
      const dialog = { width: frame.width, height: frame.maxHeight };
      return besideLayout(besideIn(dialog), dialog);
    }
    case 'medium': {
      const { width, maxHeight } = mediaDialogSize(room);
      const widest = width - 2 * space.x6;
      const beside = besideIn({ width, height: maxHeight });
      // The same answer for the slides and the details, so the frame does not change between them.
      const under = (maxHeight - size.studioHeader - size.studioDock - 2 * space.x6) * MEDIA_RATIO;
      if (stage !== 'start' && beside.across > Math.min(size.feedColumn, widest, under)) {
        return besideLayout(beside, { width, height: maxHeight });
      }
      const dock = stage === 'details' ? size.studioDockDetails : size.studioDock;
      const height = stackedHeight(width, maxHeight);
      const ground = { width, height: Math.max(height - size.studioHeader - dock, 0) };
      const canvas = canvasOf(
        Math.min(size.feedColumn, widest, (ground.height - 2 * space.x6) * MEDIA_RATIO),
      );
      return {
        mode: 'medium',
        dialog: { width, height },
        stage: ground,
        canvas,
        place: placeIn(ground, canvas, size.studioHeader),
        lead: 0,
        strip: 'stage',
        dock,
        preview: 'beside',
      };
    }
    case 'compact': {
      const { top, bottom } = room.insets;
      const tall = room.height - top - bottom;
      const free = tall - size.studioHeader - DOCK;
      const stageHeight = Math.round(Math.max(Math.min(room.width / MEDIA_RATIO, free), 0));
      const beside = besideIn({ width: room.width, height: tall });
      if (stage !== 'start' && beside.across > Math.min(room.width, stageHeight * MEDIA_RATIO)) {
        return besideLayout(beside, null);
      }
      const ground = { width: room.width, height: stageHeight };
      const lead = Math.max(Math.floor((free - stageHeight) / 2), 0);
      const large = Math.min(
        (tall - size.studioHeader - WORDS) * MEDIA_RATIO,
        room.width * PREVIEW.share,
      );
      const over = large >= PREVIEW.least;
      const canvas =
        stage === 'details'
          ? canvasOf(over ? large : size.studioPreview)
          : canvasOf(Math.min(room.width, stageHeight * MEDIA_RATIO));
      const previewX = over ? Math.round((room.width - canvas.width) / 2) : space.x4;
      return {
        mode: 'compact',
        dialog: null,
        stage: ground,
        canvas,
        place:
          stage === 'details'
            ? { x: previewX, y: size.studioHeader + space.x3, ...canvas }
            : placeIn(ground, canvas, size.studioHeader + lead),
        lead,
        strip: 'stage',
        dock: 0,
        preview: over ? 'over' : 'beside',
      };
    }
  }
}
