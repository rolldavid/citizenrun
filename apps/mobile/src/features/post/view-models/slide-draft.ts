import { LIMITS } from '@citizenrun/shared';
import {
  isSlideSticker,
  normalizeSlideText,
  repairBox,
  SLIDE_VERSION,
  SLIDE_WRAP,
} from '@citizenrun/shared/slide';
import type {
  SlideBackgroundId,
  SlideBox,
  SlideDesign,
  SlideItem,
  SlideRatio,
  SlideSticker,
} from '@citizenrun/shared/slide';

// SCR-create: the words on one item of a post while they are edited, and what of them is posted.
// Pure: no React, no clock, no wording.

/** A tag as the person sees it: `label` is the office title, the person's name or `@handle`. */
export type ChosenTag = { id: string; kind: 'office' | 'person' | 'user'; label: string };

export type StudioText = SlideBox & { id: string };
/** `tag`: what a sticker that names somebody or an office tags the post with while it is there. */
export type StudioSticker = SlideSticker & { id: string; tag?: ChosenTag };
/** What lies on a slide and is moved, sized and turned by hand. */
export type StudioBox = StudioText | StudioSticker;

/** What is on an item: a text slide has a background, and what lies on a photo has none. */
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
export function tidyBox<Box extends SlideItem>(box: Box): Box {
  const place = {
    ...box,
    x: rounded(within(box.x, CENTRE), 4),
    y: rounded(within(box.y, CENTRE), 4),
    scale: rounded(within(box.scale, SCALE), 3),
    rotation: rounded(oneTurn(box.rotation), 1),
  };
  return 'wrap' in place ? { ...place, wrap: rounded(within(place.wrap, SLIDE_WRAP), 1) } : place;
}

/** A text in a color that reads where it stands; a sticker brings its own colors. */
export function readable(box: StudioBox, background: SlideBackgroundId | null): StudioBox {
  return isSlideSticker(box) ? box : repairBox(box, background);
}

/** An empty box in the middle: white, or ink on a light background, and on the veil on a photo. */
export function newStudioBox(
  id: string,
  background: SlideBackgroundId | null,
  overrides: Partial<SlideBox> = {},
): StudioText {
  const box: StudioText = {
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

/** A box as it is stored: without what only the studio knows of it. */
function storedBox(box: StudioBox): SlideItem {
  const { id: _id, ...item } = box;
  const text = normalizeSlideText(box.text);
  if (!('sticker' in item)) return { ...item, text };
  const { tag: _tag, ...sticker } = item;
  return { ...sticker, text };
}

/** The design sent with the post: empty texts left out; null when nothing lies on the slide. */
export function slideForPost(draft: SlideDraft, ratio: SlideRatio): SlideDesign | null {
  const boxes = draft.boxes.map(storedBox).filter((box) => box.text !== '');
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
  // Only a text slide needs something on it: a photo with nothing is posted as a photo.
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

/** The tags of a post: those chosen by hand, then those its stickers bring, each once. */
export function tagsWith(
  chosen: readonly ChosenTag[],
  media: readonly { slide?: SlideDraft | null }[],
): readonly ChosenTag[] {
  const brought = media.flatMap((item) =>
    (item.slide?.boxes ?? []).flatMap((box) => (isSlideSticker(box) ? (box.tag ?? []) : [])),
  );
  const known = new Set(chosen.map((tag) => tag.id));
  const more = brought.filter((tag) => {
    if (known.has(tag.id)) return false;
    known.add(tag.id);
    return true;
  });
  return more.length === 0 ? chosen : [...chosen, ...more];
}

/** The items without the stickers of a tag; the same items when no sticker is of it. */
export function withoutTag<Item extends { slide?: SlideDraft | null }>(
  media: readonly Item[],
  tagId: string,
): readonly Item[] {
  const isOf = (box: StudioBox): boolean => isSlideSticker(box) && box.tag?.id === tagId;
  if (!media.some((item) => item.slide?.boxes.some(isOf) === true)) return media;
  return media.map((item) =>
    item.slide == null
      ? item
      : {
          ...item,
          slide: { ...item.slide, boxes: item.slide.boxes.filter((box) => !isOf(box)) },
        },
  );
}

/** What a sticker that tags says: an account's handle, a person's name after the same sign, or an office. */
export function tagWords({ kind, label }: ChosenTag): string {
  const words = kind === 'person' ? `@${label}` : label;
  const letters = Array.from(words);
  if (letters.length <= LIMITS.slideStickerChars) return words.trim();
  // A long name ends after a word, and says that it goes on.
  const kept = letters.slice(0, LIMITS.slideStickerChars - 1).join('');
  const end = letters[LIMITS.slideStickerChars - 1] === ' ' ? kept.length : kept.lastIndexOf(' ');
  return `${(end > 0 ? kept.slice(0, end) : kept).replace(/[\s,.;:–—-]+$/u, '')}…`;
}
