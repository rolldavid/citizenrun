import { typeRoles } from '@citizenrun/shared';

import { size, space, textScale } from '@/ui/tokens';

/** The five steps of sign-up; the account is the first, and signing in is a part of it. */
export type SignUpStep = 1 | 2 | 3 | 4 | 5;

/** Sign-up has five steps, and the account is the first. */
export const SIGN_UP_STEPS = 5;

/** The room between the hero's panel and the window's edges. */
export const HALF_EDGE = space.x4;
/** The room inside the panel: at its sides, over the lockup and under the offices. */
export const PANEL_SIDE = space.x8 + space.x2;
export const PANEL_FOOT = space.x8;
/** Three offices stand under the words, as wide as a feed column together. */
export const HERO_PICTURES = 3;
export const PICTURE_GAP = space.x3;
export const PICTURES_OVER = space.x8;
export const PICTURE_RATIO = 5 / 4;

/** Two lines of headline and two of body, as the panel's words are written. */
export const WORDS_HEIGHT =
  2 * typeRoles.displayHero.lineHeight + space.x3 + 2 * typeRoles.body.lineHeight;

/**
 * What a wide window is centered on: the words of the panel with the offices under them. The step
 * beside them starts on the same line, whatever its own height, so it never moves from step to step.
 */
const CENTERED =
  WORDS_HEIGHT +
  PICTURES_OVER +
  ((size.feedColumn - (HERO_PICTURES - 1) * PICTURE_GAP) / HERO_PICTURES) * PICTURE_RATIO;

/** The least room over a step, which its way back stands in. */
const LEAST_TOP = 2 * space.x12;

/** How far under the top of the window a step's heading and the panel's headline start. */
export function stepTop(freeHeight: number): number {
  return Math.max(LEAST_TOP, Math.round((freeHeight - CENTERED) / 2));
}

/** How wide the panel's one column is, for the half's own width. */
export function heroColumnWidth(halfWidth: number): number {
  return Math.max(0, Math.min(size.feedColumn, halfWidth - HALF_EDGE - 2 * PANEL_SIDE));
}

/** How wide each of the three offices in the panel is. */
export function heroPictureWidth(halfWidth: number): number {
  const room = heroColumnWidth(halfWidth) - (HERO_PICTURES - 1) * PICTURE_GAP;
  return Math.max(0, Math.floor(room / HERO_PICTURES));
}

/** The least room over and under the tiles of the band, between the lockup and the words. */
const BAND_GAP = space.x4;
/** A canvas narrower than a grid's cell sets its words too small to read. */
const LEAST_CANVAS = size.canvasMinCell;
/** On a phone the tiles stand nearer the band's edges than its words, and nearer each other. */
export const BAND_SIDE = space.x6;
export const PLATE_SIDE = space.x3;
export const PLATE_GAP = space.x2;
/** The room inside a plate's edges, round its words. */
export const PLATE_INSET = space.x2;
/** The air between the lines that say the office and the figure under them. */
export const PLATE_AIR = space.x2;
/** The room between a title and the place under it. */
export const PLATE_LINE = space.x1;
/** What a plate says: a kind of office by its name; an office and its place; its pay too. */
export type PlateSays = 'name' | 'place' | 'pay';
/** How high the words of a plate stand, with a title of two lines. */
export function plateWords(says: PlateSays, scale: number): number {
  const { meta, caption, bodyStrong } = typeRoles;
  const title = 2 * meta.lineHeight * scale;
  const place = says === 'name' ? 0 : PLATE_LINE + caption.lineHeight * scale;
  const pay = says === 'pay' ? PLATE_AIR + (bodyStrong.lineHeight + meta.lineHeight) * scale : 0;
  return Math.ceil(title + place + pay) + 2 * PLATE_INSET;
}
export const PLATE_PICTURE_MIN = 2 * space.x8;
/** A plate is at most this much taller than it is wide, and a drawing alone this much. */
const PLATE_RATIO_MAX = 2.1;
const DRAWING_RATIO_MAX = 1.1;

/**
 * One of the three offices in the band: a plate on a phone, a canvas on a tablet, and where neither
 * fits a drawing alone.
 */
export type BandTile = { kind: 'plate' | 'canvas' | 'drawing'; width: number; height: number };

/**
 * The tiles for the room the band has to spare, `width` by `height` between its words' edges. Where
 * offices with their words do not fit whole, or a phone's text is large, a lower row of drawings
 * stands there; null where that does not fit either, so none is ever cut.
 */
export function bandTile(
  width: number,
  height: number,
  compact: boolean,
  scale: number,
): BandTile | null {
  const room = Math.floor(height) - 2 * BAND_GAP;
  const row = compact ? width + 2 * (BAND_SIDE - PLATE_SIDE) : width;
  const gaps = (HERO_PICTURES - 1) * (compact ? PLATE_GAP : PICTURE_GAP);
  const across = Math.floor((row - gaps) / HERO_PICTURES);
  if (compact) {
    const least = PLATE_PICTURE_MIN + plateWords('place', scale);
    if (scale < textScale.tightFrom && room >= least) {
      return {
        kind: 'plate',
        width: across,
        height: Math.max(least, Math.min(room, Math.round(across * PLATE_RATIO_MAX))),
      };
    }
  } else {
    const canvas = Math.min(across, Math.floor(room / PICTURE_RATIO));
    if (canvas >= LEAST_CANVAS) {
      return { kind: 'canvas', width: canvas, height: Math.round(canvas * PICTURE_RATIO) };
    }
  }
  return room < PLATE_PICTURE_MIN
    ? null
    : {
        kind: 'drawing',
        width: across,
        height: Math.min(room, Math.round(across * DRAWING_RATIO_MAX)),
      };
}
