// Which colors a box may take where it stands, as data: every pair reads at 4.5:1 or better, which
// design/slide.test.ts measures from the colors themselves. The picker offers these, a changed box is
// repaired to them, and the API takes no other.
import { SLIDE_PLATES, SLIDE_TONE_IDS } from './vocabulary.ts';
import type { SlideBackgroundId, SlidePlate, SlideToneId } from './vocabulary.ts';

const ON_DARK = ['white', 'sun'] as const;
const ON_LIGHT = ['ink', 'cobalt', 'violet', 'green', 'plum'] as const;

/** The tones words alone may take on each background, in the picker's order. */
const ON_BACKGROUND: Readonly<Record<SlideBackgroundId, readonly SlideToneId[]>> = {
  daybreak: ON_DARK,
  dusk: ON_DARK,
  dawn: ['ink'],
  cobalt: ON_DARK,
  violet: ON_DARK,
  plum: ON_DARK,
  ink: ['white', 'sun', 'coral'],
  green: ['white'],
  coral: ['ink'],
  sun: ['ink', 'cobalt', 'violet', 'plum'],
  white: ON_LIGHT,
  sky: ON_LIGHT,
  lilac: ON_LIGHT,
  blush: ON_LIGHT,
};

/**
 * The tones a box may take on a background, or on a photo when it is null. Words alone never stand
 * on a photo; a filled plate takes every tone, because its words stand on the plate.
 */
export function slideColorsFor(
  background: SlideBackgroundId | null,
  plate: SlidePlate,
): readonly SlideToneId[] {
  switch (plate) {
    case 'fill':
      return SLIDE_TONE_IDS;
    case 'veil':
      return ON_DARK;
    case 'none':
      return background === null ? [] : ON_BACKGROUND[background];
  }
}

/** The plates a box may take: a photo has no `none`. */
export function slidePlatesFor(background: SlideBackgroundId | null): readonly SlidePlate[] {
  return SLIDE_PLATES.filter((plate) => slideColorsFor(background, plate).length > 0);
}

/** A box as it may stand on a background: a plate or tone not offered there gives way. */
export function repairBox<Box extends { tone: SlideToneId; plate: SlidePlate }>(
  box: Box,
  background: SlideBackgroundId | null,
): Box {
  const plate = slidePlatesFor(background).includes(box.plate) ? box.plate : 'veil';
  const offered = slideColorsFor(background, plate);
  const [first = box.tone] = offered; // white wherever it is offered
  const tone = offered.includes(box.tone) ? box.tone : first;
  return plate === box.plate && tone === box.tone ? box : { ...box, plate, tone };
}
