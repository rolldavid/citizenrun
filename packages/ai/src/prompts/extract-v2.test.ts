import { describe, expect, it } from 'vitest';
import { FIELD_FORMATS } from '../extraction.ts';
import { EXTRACT_PROMPT_VERSION, EXTRACT_V1_INSTRUCTIONS } from './extract-v1.ts';
import { EXTRACT_V2_INSTRUCTIONS, EXTRACT_V2_PROMPT_VERSION } from './extract-v2.ts';

describe('extract-v2', () => {
  it('is the v1 block and the vacant_seats format line, nothing else', () => {
    const v1 = EXTRACT_V1_INSTRUCTIONS.split('\n');
    const v2 = EXTRACT_V2_INSTRUCTIONS.split('\n');
    expect(v2.slice(0, v1.length)).toEqual(v1);
    expect(v2.slice(v1.length)).toEqual([
      'vacant_seats: integer: seats the page says are vacant now',
    ]);
  });

  it("the added line is the field's own format", () => {
    expect(EXTRACT_V2_INSTRUCTIONS.endsWith(`\nvacant_seats: ${FIELD_FORMATS.vacant_seats}`)).toBe(
      true,
    );
    expect(FIELD_FORMATS.vacant_seats).toContain('vacant now');
  });

  it('has its own version name', () => {
    expect(EXTRACT_V2_PROMPT_VERSION).toBe('extract-v2');
    expect(EXTRACT_PROMPT_VERSION).toBe('extract-v1');
  });
});
