import { describe, expect, it } from 'vitest';
import { FIELD_FORMATS } from '../extraction.ts';
import { EXTRACT_V2_INSTRUCTIONS, EXTRACT_V2_PROMPT_VERSION } from './extract-v2.ts';
import { EXTRACT_V3_INSTRUCTIONS, EXTRACT_V3_PROMPT_VERSION } from './extract-v3.ts';

describe('extract-v3', () => {
  it('is the v2 block and the two holder format lines, nothing else', () => {
    const v2 = EXTRACT_V2_INSTRUCTIONS.split('\n');
    const v3 = EXTRACT_V3_INSTRUCTIONS.split('\n');
    expect(v3.slice(0, v2.length)).toEqual(v2);
    expect(v3.slice(v2.length)).toEqual([
      `holder_seat: ${FIELD_FORMATS.holder_seat}`,
      `holder_term_end: ${FIELD_FORMATS.holder_term_end}`,
    ]);
  });

  it("the added lines are the fields' own formats", () => {
    expect(FIELD_FORMATS.holder_seat).toContain('at most 60 characters');
    expect(FIELD_FORMATS.holder_term_end).toContain('YYYY-MM-DD, or YYYY-MM');
    expect(FIELD_FORMATS.holder_term_end).toContain('names the holder and the year');
  });

  it('has its own version name, the next after extract-v2', () => {
    expect(EXTRACT_V3_PROMPT_VERSION).toBe('extract-v3');
    expect(EXTRACT_V2_PROMPT_VERSION).toBe('extract-v2');
  });
});
