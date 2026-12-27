import { typeRoles } from '@citizenrun/shared';

import { size, space } from '@/ui/tokens';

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
