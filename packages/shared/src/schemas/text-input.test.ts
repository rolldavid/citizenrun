import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { optionalText, requiredText } from './text-input.ts';

function fieldCodes(result: z.ZodSafeParseResult<unknown>): unknown[] {
  return result.success
    ? []
    : result.error.issues.map((issue) =>
        issue.code === 'custom' ? issue.params?.['code'] : issue.code,
      );
}

describe('request text', () => {
  it('optional text is normalised and trimmed', () => {
    const schema = z.object({ note: optionalText(10) });
    // 'e' followed by a combining acute accent becomes the one code point 'é' (NFC).
    expect(schema.parse({ note: '  é  ' })).toEqual({ note: 'é' });
    expect(schema.parse({ note: '   ' })).toEqual({ note: null });
    expect(schema.parse({ note: null })).toEqual({ note: null });
    expect(schema.parse({})).toEqual({});
  });

  it('length is counted in code points', () => {
    const schema = optionalText(3);
    expect(schema.parse('😀😀😀')).toBe('😀😀😀');
    const over = schema.safeParse('😀😀😀😀');
    expect(over.success).toBe(false);
    expect(fieldCodes(over)).toEqual(['too_long']);
    // Over the raw bound of four units per code point: refused before normalising.
    const raw = schema.safeParse('a'.repeat(4 * 3 + 1));
    expect(raw.success).toBe(false);
    expect(fieldCodes(raw)).toEqual(['too_big']);
    expect(requiredText(3).safeParse('a'.repeat(13)).success).toBe(false);
  });

  it('required text is never empty', () => {
    const schema = requiredText(5);
    const empty = schema.safeParse('  ');
    expect(empty.success).toBe(false);
    expect(fieldCodes(empty)).toEqual(['too_short']);
    expect(schema.parse('a')).toBe('a');
    expect(schema.parse(' á ')).toBe('á');
    expect(fieldCodes(schema.safeParse('abcdef'))).toEqual(['too_long']);
    expect(schema.safeParse(null).success).toBe(false);
  });
});
