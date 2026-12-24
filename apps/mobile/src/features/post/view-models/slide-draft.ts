import { LIMITS } from '@citizenrun/shared';
import { normalizeSlideText, repairBox, SLIDE_VERSION, SLIDE_WRAP } from '@citizenrun/shared/slide';
import type {
  SlideBackgroundId,
  SlideBox,
  SlideDesign,
  SlideRatio,
} from '@citizenrun/shared/slide';

// SCR-create: the words on one item of a post while they are edited, and what of them is posted.
// Pure: no React, no clock, no wording.

export type StudioBox = SlideBox & { id: string };

/** The words on an item: a text slide has a background, words on a photo have none. */
export type SlideDraft = {
  background: SlideBackgroundId | null;
  /** Back to front. The box being typed in may be empty. */
  boxes: readonly StudioBox[];
};

/** Why words cannot be kept or posted: none at all, too many characters, too many line breaks. */
export type SlideProblem = 'empty' | 'textFull' | 'linesFull';

/** The ranges the studio sets, narrower than those a post may store. */
const CENTRE = { min: 0.04, max: 0.96 };
const SCALE = { min: 0.6, max: 4 };
const HALF_TURN = 180;
const FULL_TURN = 360;

function within(value: number, range: { min: number; max: number }): number {
  return Math.min(range.max, Math.max(range.min, value));
}

function rounded(value: number, digits: number): number {
  const unit = 10 ** digits;
  return Math.round(value * unit) / unit;
}

function oneTurn(degrees: number): number {
  if (degrees >= -HALF_TURN && degrees <= HALF_TURN) return degrees;
  return ((((degrees + HALF_TURN) % FULL_TURN) + FULL_TURN) % FULL_TURN) - HALF_TURN;
}

/** A box with every number inside its range, as short as it is sent. */
export function tidyBox<Box extends SlideBox>(box: Box): Box {
  return {
    ...box,
    x: rounded(within(box.x, CENTRE), 4),
    y: rounded(within(box.y, CENTRE), 4),
    scale: rounded(within(box.scale, SCALE), 3),
    wrap: rounded(within(box.wrap, SLIDE_WRAP), 1),
    rotation: rounded(oneTurn(box.rotation), 1),
  };
}

/** An empty box in the middle: white, or ink on a light background, and on the veil on a photo. */
export function newStudioBox(
  id: string,
  background: SlideBackgroundId | null,
  overrides: Partial<SlideBox> = {},
): StudioBox {
  const box: StudioBox = {
    id,
    text: '',
    font: 'jakarta-bold',
    tone: 'white',
    plate: 'none',
    align: 'center',
    x: 0.5,
    y: 0.5,
    scale: 1,
    wrap: SLIDE_WRAP.default,
    rotation: 0,
    ...overrides,
  };
  return repairBox(tidyBox(box), background);
}

/** The design sent with the post: empty boxes left out; null when no box has words. */
export function slideForPost(draft: SlideDraft, ratio: SlideRatio): SlideDesign | null {
  const boxes = draft.boxes
    .map(({ id: _id, ...box }) => ({ ...box, text: normalizeSlideText(box.text) }))
    .filter((box) => box.text !== '');
  if (boxes.length === 0) return null;
  return { v: SLIDE_VERSION, ratio, background: draft.background, boxes };
}

/** The characters of a text as the API counts them. */
export function slideTextLength(text: string): number {
  return Array.from(normalizeSlideText(text)).length;
}

/** Why the words cannot be posted, by the limits the API checks; null when they can. */
export function slideProblem(draft: SlideDraft): SlideProblem | null {
  const texts = draft.boxes.map((box) => normalizeSlideText(box.text));
  // Only a text slide needs words: a photo with none is posted as a photo.
  if (texts.every((text) => text === '')) return draft.background === null ? null : 'empty';
  if (texts.some((text) => text.split('\n').length - 1 > LIMITS.slideBoxLineBreaks)) {
    return 'linesFull';
  }
  const lengths = texts.map((text) => Array.from(text).length);
  const full =
    lengths.some((length) => length > LIMITS.slideBoxChars) ||
    lengths.reduce((sum, length) => sum + length, 0) > LIMITS.slideChars;
  return full ? 'textFull' : null;
}
