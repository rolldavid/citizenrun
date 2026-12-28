import type { SlideBox, SlideSticker } from '../schemas/slide.ts';

// A slide's list holds words and stickers together, back to front.

/** True for a sticker: an entry that says which one it is. */
export function isSlideSticker<Sticker extends SlideSticker>(
  item: Sticker | SlideBox,
): item is Sticker {
  return 'sticker' in item;
}
