// The quiet place behind the hero's small line in a wide window: the points of the map fade to nothing
// where it stands, so the ground behind the words is calm.
import { landingWide } from '@citizenrun/shared/landing';

import type { Stage } from '../components/stage';

/** The small line as it is laid out: how far under the hero's first words it begins, and its size. */
export type Line = { y: number; width: number; height: number };
/** A box by its middle, and how far beside it and over and under it the points take to come back. */
export type Quiet = {
  x: number;
  y: number;
  halfWidth: number;
  halfHeight: number;
  easeX: number;
  easeY: number;
};

/**
 * On the stage: how much smaller than the line the box is, and the way from it until all is there. It
 * begins under the ends of the line, where nearly nothing is seen yet, so that its shape is round.
 */
const LESS = { atEnd: 60, over: 14 } as const;
const EASE = { x: 140, y: 100 } as const;

/** Where it is in the window, before any scroll. */
export function quietOn({ scale, left, top }: Stage, { y, width, height }: Line): Quiet {
  return {
    x: left + (landingWide.left - LESS.atEnd / 2) * scale + width / 2,
    y: top + landingWide.top * scale + y + height / 2,
    halfWidth: width / 2 - (LESS.atEnd / 2) * scale,
    halfHeight: height / 2 - LESS.over * scale,
    easeX: EASE.x * scale,
    easeY: EASE.y * scale,
  };
}

/** How much of a point is seen, from 0 to 1. The light map's programs have the same sum. */
export function seenAt(quiet: Quiet, x: number, y: number): number {
  const away = Math.hypot(
    Math.max(0, Math.abs(x - quiet.x) - quiet.halfWidth) / quiet.easeX,
    Math.max(0, Math.abs(y - quiet.y) - quiet.halfHeight) / quiet.easeY,
  );
  const share = Math.min(1, away);
  return share * share * (3 - 2 * share);
}
