import { z } from 'zod';
import { codePointCount } from '../policy/code-points.ts';
import { LIMITS } from '../policy/limits.ts';
import {
  SLIDE_ALIGNS,
  SLIDE_BACKGROUND_IDS,
  SLIDE_FONT_IDS,
  SLIDE_PLATES,
  SLIDE_RATIOS,
  SLIDE_ROTATION,
  SLIDE_SCALE,
  SLIDE_STICKER_IDS,
  SLIDE_TONE_IDS,
  SLIDE_VERSION,
  SLIDE_WRAP,
} from '../slide/vocabulary.ts';
import { isSlideSticker } from '../slide/items.ts';
import { slideColorsFor } from '../slide/pairs.ts';
import { normalizeSlideText } from '../slide/words.ts';

// The design of a slide as a post stores it (T-post_media `slide`). Strict: an unknown key or id is
// refused, never kept.

function lineBreaks(text: string): number {
  return text.split('\n').length - 1;
}

const SlideTextSchema = z
  .string()
  // Bounds the work done before normalising: four units for each allowed code point.
  .max(LIMITS.slideBoxChars * 4)
  .transform(normalizeSlideText)
  .superRefine((text, ctx) => {
    const length = codePointCount(text);
    if (length === 0) {
      ctx.addIssue({
        code: 'custom',
        params: { code: 'too_short' },
        message: 'The text is empty.',
      });
    } else if (length > LIMITS.slideBoxChars || lineBreaks(text) > LIMITS.slideBoxLineBreaks) {
      ctx.addIssue({
        code: 'custom',
        params: { code: 'too_long' },
        message: 'The text is too long.',
      });
    }
  });

/** One text box of a slide. */
export const SlideBoxSchema = z
  .strictObject({
    text: SlideTextSchema,
    font: z.enum(SLIDE_FONT_IDS),
    tone: z.enum(SLIDE_TONE_IDS),
    plate: z.enum(SLIDE_PLATES),
    align: z.enum(SLIDE_ALIGNS),
    /** The box's centre, as shares of the slide's width and height. */
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    scale: z.number().min(SLIDE_SCALE.min).max(SLIDE_SCALE.max),
    /** The width its lines break within, in canvas units; the scale does not change it. */
    wrap: z.number().min(SLIDE_WRAP.min).max(SLIDE_WRAP.max).default(SLIDE_WRAP.default),
    /** Degrees, clockwise. */
    rotation: z.number().min(SLIDE_ROTATION.min).max(SLIDE_ROTATION.max),
  })
  .meta({ id: 'SlideBox' });

export type SlideBox = z.infer<typeof SlideBoxSchema>;

/** One emoji: a single grapheme that Unicode recommends for exchange, joined ones and flags too. */
function isOneEmoji(text: string): boolean {
  // Made where it is used: an engine without set notation can still load this file.
  return new RegExp('^\\p{RGI_Emoji}$', 'v').test(text);
}

const StickerTextSchema = z
  .string()
  .max(LIMITS.slideStickerChars * 4)
  .transform(normalizeSlideText)
  .superRefine((text, ctx) => {
    const length = codePointCount(text);
    if (length === 0) {
      ctx.addIssue({
        code: 'custom',
        params: { code: 'too_short' },
        message: 'The sticker says nothing.',
      });
    } else if (length > LIMITS.slideStickerChars || lineBreaks(text) > 0) {
      ctx.addIssue({
        code: 'custom',
        params: { code: 'too_long' },
        message: 'The sticker says too much.',
      });
    }
  });

/** One sticker of a slide. Its words are the client's, whichever sticker it is, and are screened. */
export const SlideStickerSchema = z
  .strictObject({
    sticker: z.enum(SLIDE_STICKER_IDS),
    /** What it says: the emoji, a name, or the words of a drawing. */
    text: StickerTextSchema,
    /** Its centre, as shares of the slide's width and height. */
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    scale: z.number().min(SLIDE_SCALE.min).max(SLIDE_SCALE.max),
    /** Degrees, clockwise. */
    rotation: z.number().min(SLIDE_ROTATION.min).max(SLIDE_ROTATION.max),
  })
  .superRefine(({ sticker, text }, ctx) => {
    if (sticker !== 'emoji' || isOneEmoji(text)) return;
    ctx.addIssue({
      code: 'custom',
      path: ['text'],
      params: { code: 'not_allowed' },
      message: 'An emoji sticker is one emoji.',
    });
  })
  .meta({ id: 'SlideSticker' });

export type SlideSticker = z.infer<typeof SlideStickerSchema>;

/** Words or a sticker. Both are strict, so an entry with `sticker` is a sticker and no box. */
export type SlideItem = SlideBox | SlideSticker;

/**
 * A slide: words and stickers on a background, or on a photo when `background` is null. `boxes` go
 * back to front.
 */
export const SlideDesignSchema = z
  .strictObject({
    v: z.literal(SLIDE_VERSION),
    ratio: z.enum(SLIDE_RATIOS),
    background: z.enum(SLIDE_BACKGROUND_IDS).nullable(),
    boxes: z
      .array(z.union([SlideBoxSchema, SlideStickerSchema]))
      .min(1)
      .max(LIMITS.slideBoxes + LIMITS.slideStickers)
      .superRefine((boxes, ctx) => {
        const stickers = boxes.filter(isSlideSticker).length;
        if (stickers > LIMITS.slideStickers || boxes.length - stickers > LIMITS.slideBoxes) {
          ctx.addIssue({
            code: 'custom',
            params: { code: 'too_long' },
            message: 'The slide holds too many texts or stickers.',
          });
        }
        const total = boxes.reduce((sum, box) => sum + codePointCount(box.text), 0);
        if (total > LIMITS.slideChars) {
          ctx.addIssue({
            code: 'custom',
            params: { code: 'too_long' },
            message: 'The slide holds too much text.',
          });
        }
      }),
  })
  .superRefine(({ background, boxes }, ctx) => {
    boxes.forEach((box, index) => {
      // A sticker brings its own ground with it.
      if (isSlideSticker(box) || slideColorsFor(background, box.plate).includes(box.tone)) return;
      ctx.addIssue({
        code: 'custom',
        path: ['boxes', index, 'tone'],
        params: { code: 'not_allowed' },
        message: 'The text cannot be read there.',
      });
    });
  })
  .meta({ id: 'SlideDesign' });

export type SlideDesign = z.infer<typeof SlideDesignSchema>;
