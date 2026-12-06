import { z } from 'zod';
import { codePointCount } from '../policy/code-points.ts';

// User text in request bodies (R-138): NFC-normalised and trimmed, then measured in code points. The
// raw bound of four units per allowed code point limits the work done before normalising.

function normalisedText(max: number) {
  return z
    .string()
    .max(max * 4)
    .transform((raw) => raw.normalize('NFC').trim());
}

/** Optional user text: NFC-normalised and trimmed; empty becomes null; at most `max` code points. */
export function optionalText(max: number) {
  return normalisedText(max)
    .superRefine((text, ctx) => {
      if (codePointCount(text) > max) {
        ctx.addIssue({
          code: 'custom',
          params: { code: 'too_long' },
          message: 'The text is too long.',
        });
      }
    })
    .transform((text): string | null => (text === '' ? null : text))
    .nullable()
    .optional();
}

/** Required user text: NFC-normalised and trimmed; 1 to `max` code points. */
export function requiredText(max: number) {
  return normalisedText(max).superRefine((text, ctx) => {
    const length = codePointCount(text);
    if (length === 0) {
      ctx.addIssue({
        code: 'custom',
        params: { code: 'too_short' },
        message: 'The text is empty.',
      });
    } else if (length > max) {
      ctx.addIssue({
        code: 'custom',
        params: { code: 'too_long' },
        message: 'The text is too long.',
      });
    }
  });
}
