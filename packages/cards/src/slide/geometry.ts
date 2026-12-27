import type { SlideBox, SlideRatio, SlideSticker } from '@citizenrun/shared/slide';
import { SLIDE } from '../canvas.ts';
import { layoutSlide, slideSize } from './layout.ts';

// How a box behaves under a hand (D-1084): what it snaps to, and how it is kept on its canvas. Pure,
// and the same on every platform.

/** The range of sizes the studio sets; a stored slide may go lower. */
export const STUDIO_SCALE = { min: 0.6, max: 4 } as const;
/** Where a box's centre may be, as a share of the canvas. */
export const STUDIO_CENTRE = { min: 0.04, max: 0.96 } as const;
/** How near a line a box snaps to it, in units. */
export const STUDIO_SNAP = 0.014 * SLIDE.width;
/** The line inside each edge that an upright box snaps to, in units. */
export const STUDIO_MARGIN = 60;
/** The turn, in degrees, within which a box still counts as upright. */
const UPRIGHT = 1;
/** How near a multiple of 45 degrees a turn snaps to it. */
export const STUDIO_TURN_SNAP = 4;
const TURN_STEP = 45;
const HALF_TURN = 180;
const FULL_TURN = 360;
/** The most of the canvas's height a box may take, and the step it shrinks by until it does. */
export const STUDIO_FIT = 0.94;
const FIT_STEP = 0.96;

type Sized =
  | Pick<SlideBox, 'text' | 'font' | 'scale' | 'wrap'>
  | Pick<SlideSticker, 'sticker' | 'text' | 'scale'>;

/** The size of a text or a sticker on the canvas, a plate's room included, before it is turned. */
export function slideBoxSize(box: Sized): { width: number; height: number } {
  const place = { x: 0, y: 0, rotation: 0 };
  const look = { tone: 'white', plate: 'none', align: 'center' } as const;
  // Only what the layout reads: the item may carry more.
  const boxes =
    'sticker' in box
      ? [{ sticker: box.sticker, text: box.text, scale: box.scale, ...place }]
      : [{ text: box.text, font: box.font, scale: box.scale, wrap: box.wrap, ...look, ...place }];
  const [placed] = layoutSlide({ ratio: 'square', background: null, boxes }).boxes;
  if (placed === undefined) return { width: 0, height: 0 };
  return { width: placed.width * box.scale, height: placed.height * box.scale };
}

/** A box taller than its canvas allows, made smaller until it fits or is at the smallest size. */
export function fitBox<Box extends Sized>(box: Box, ratio: SlideRatio): Box {
  const limit = slideSize(ratio).height * STUDIO_FIT;
  let fitted = box;
  while (fitted.scale > STUDIO_SCALE.min && slideBoxSize(fitted).height > limit) {
    fitted = { ...fitted, scale: Math.max(STUDIO_SCALE.min, fitted.scale * FIT_STEP) };
  }
  return fitted;
}

/** One axis of a move, in units: the centre, and the line it snapped to. */
function snapAxis(
  at: number,
  length: number,
  half: number | null,
): { at: number; guide: number | null } {
  'worklet';
  const near = (from: number, to: number): boolean => Math.abs(from - to) < STUDIO_SNAP;
  if (near(at, length / 2)) return { at: length / 2, guide: length / 2 };
  if (half === null) return { at, guide: null };
  const end = length - STUDIO_MARGIN;
  if (near(at - half, STUDIO_MARGIN)) return { at: STUDIO_MARGIN + half, guide: STUDIO_MARGIN };
  if (near(at + half, end)) return { at: end - half, guide: end };
  return { at, guide: null };
}

/** A share of the canvas a box's centre may stand at. */
function keptCentre(share: number): number {
  'worklet';
  return Math.min(STUDIO_CENTRE.max, Math.max(STUDIO_CENTRE.min, share));
}

export type SnappedMove = {
  x: number;
  y: number;
  /** The lines to show, in canvas units from the left and from the top. */
  guides: { x: number | null; y: number | null };
};

/**
 * Where a dragged box goes when its size is already known, in units: what `snapMove` answers, for
 * the thread that draws. The size counts only while the box is upright.
 */
export function snapSized(
  box: { width: number; height: number; rotation: number },
  x: number,
  y: number,
  canvas: { width: number; height: number },
): SnappedMove {
  'worklet';
  const upright = Math.abs(box.rotation) < UPRIGHT;
  const across = snapAxis(x * canvas.width, canvas.width, upright ? box.width / 2 : null);
  const down = snapAxis(y * canvas.height, canvas.height, upright ? box.height / 2 : null);
  return {
    x: keptCentre(across.at / canvas.width),
    y: keptCentre(down.at / canvas.height),
    guides: { x: across.guide, y: down.guide },
  };
}

/** Where a dragged box goes: to a centre line or, when upright, with an edge to a margin. */
export function snapMove(
  box: Sized & Pick<SlideBox, 'rotation'>,
  x: number,
  y: number,
  ratio: SlideRatio,
): SnappedMove {
  return snapSized({ ...slideBoxSize(box), rotation: box.rotation }, x, y, slideSize(ratio));
}

/** Degrees brought into one turn: above -180, up to 180. */
export function oneTurn(degrees: number): number {
  'worklet';
  const turned = ((((degrees + HALF_TURN) % FULL_TURN) + FULL_TURN) % FULL_TURN) - HALF_TURN;
  return turned === -HALF_TURN ? HALF_TURN : turned;
}

/** A turn, taken to the nearest multiple of 45 degrees when it is close to it. */
export function snapTurn(degrees: number): { rotation: number; snapped: boolean } {
  'worklet';
  const near = Math.round(degrees / TURN_STEP) * TURN_STEP;
  const snapped = Math.abs(degrees - near) < STUDIO_TURN_SNAP;
  return { rotation: oneTurn(snapped ? near : degrees), snapped };
}
