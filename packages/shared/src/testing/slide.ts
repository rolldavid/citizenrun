import type { SlideBox, SlideDesign, SlideSticker } from '../schemas/slide.ts';
import { repairBox } from '../slide/pairs.ts';

/** The API's own check of a design, for tests of the app, whose entry has no validators. */
export { SlideDesignSchema } from '../schemas/slide.ts';

/** A valid slide with one box of `text`, on a cobalt background unless told otherwise. The box takes a
 *  plate and tone allowed there, unless `box` names them. */
export function slideDesign(
  text: string,
  overrides: Partial<Omit<SlideDesign, 'boxes'>> & { box?: Partial<SlideBox> } = {},
): SlideDesign {
  const { box, background = 'cobalt', ...design } = overrides;
  const look = repairBox({ tone: 'white', plate: 'none' }, background);
  return {
    v: 1,
    ratio: 'portrait',
    ...design,
    background,
    boxes: [
      {
        text,
        font: 'jakarta-bold',
        ...look,
        align: 'center',
        x: 0.5,
        y: 0.5,
        scale: 1,
        wrap: 948,
        rotation: 0,
        ...box,
      },
    ],
  };
}

/** A valid sticker that says `text`, in the middle of a slide. */
export function slideSticker(text: string, overrides: Partial<SlideSticker> = {}): SlideSticker {
  return { sticker: 'my-town', text, x: 0.5, y: 0.5, scale: 1, rotation: 0, ...overrides };
}
