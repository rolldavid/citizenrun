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
  SLIDE_TONE_IDS,
  SLIDE_VERSION,
  SLIDE_WRAP,
} from '../slide/vocabulary.ts';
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

/** A slide: words on a background, or on a photo when `background` is null. Boxes go back to front. */
export const SlideDesignSchema = z
  .strictObject({
    v: z.literal(SLIDE_VERSION),
    ratio: z.enum(SLIDE_RATIOS),
    background: z.enum(SLIDE_BACKGROUND_IDS).nullable(),
    boxes: z
      .array(SlideBoxSchema)
      .min(1)
      .max(LIMITS.slideBoxes)
      .superRefine((boxes, ctx) => {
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
      if (slideColorsFor(background, box.plate).includes(box.tone)) return;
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
