// The stored vocabulary of a slide: one image of a post that carries a person's words. An id is
// written with the post for good, so it is never renamed or removed; a new one may be added.

export const SLIDE_VERSION = 1;

/** The posted shapes: 1080 by 1080 and 1080 by 1350 pixels. */
export const SLIDE_RATIOS = ['square', 'portrait'] as const;
export type SlideRatio = (typeof SLIDE_RATIOS)[number];

/** In the picker's order. */
export const SLIDE_BACKGROUND_IDS = [
  'daybreak',
  'dusk',
  'dawn',
  'cobalt',
  'violet',
  'plum',
  'ink',
  'green',
  'coral',
  'sun',
  'white',
  'sky',
  'lilac',
  'blush',
] as const;
export type SlideBackgroundId = (typeof SLIDE_BACKGROUND_IDS)[number];

/** The colors a box can take, for its words or for its plate, in the picker's order. */
export const SLIDE_TONE_IDS = [
  'white',
  'ink',
  'sun',
  'coral',
  'cobalt',
  'violet',
  'green',
  'plum',
] as const;
export type SlideToneId = (typeof SLIDE_TONE_IDS)[number];

/** `none`: the words alone. `fill`: a plate in the box's tone. `veil`: a translucent dark plate. */
export const SLIDE_PLATES = ['none', 'fill', 'veil'] as const;
export type SlidePlate = (typeof SLIDE_PLATES)[number];

export const SLIDE_ALIGNS = ['left', 'center', 'right'] as const;
export type SlideAlign = (typeof SLIDE_ALIGNS)[number];

/** In the picker's order. */
export const SLIDE_FONT_IDS = [
  'jakarta-bold',
  'instrument-serif',
  'anton',
  'zilla-slab',
  'space-mono',
  'caveat-brush',
] as const;
export type SlideFontId = (typeof SLIDE_FONT_IDS)[number];

/** How far a box may be scaled; 1 is the drawing's own type size. */
export const SLIDE_SCALE = { min: 0.4, max: 4 } as const;
/**
 * How wide a box's lines may be, in units of a canvas 1080 wide, at the box's own scale. A box that is
 * scaled takes its wrap along, so that its lines stay: at the largest scale the usual width is 3792.
 */
export const SLIDE_WRAP = { min: 20, max: 3792, default: 948 } as const;
/** The turn of a box in degrees, clockwise. */
export const SLIDE_ROTATION = { min: -180, max: 180 } as const;

/**
 * What a sticker can be. `emoji`, `mention` and `place` say what a person chose: one emoji, a name with
 * its @, and an office. The others are the app's own drawings, those with words first.
 */
export const SLIDE_STICKER_IDS = [
  'emoji',
  'mention',
  'place',
  'run',
  'open-seat',
  'im-running',
  'vote',
  'meet-me',
  'my-town',
  'thank-you',
  'join-us',
  'hello',
  'today',
  'star',
  'heart',
  'check',
  'arrow',
  'circle',
  'underline',
  'sparkles',
  'sun',
  'megaphone',
  'ballot',
] as const;
export type SlideStickerId = (typeof SLIDE_STICKER_IDS)[number];
