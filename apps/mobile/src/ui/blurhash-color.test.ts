import { describe, expect, it } from 'vitest';

import { averageColor } from './blurhash-color';

// Fixture strings: three BlurHashes of synthetic pictures.
const FIRST = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj';
const SECOND = 'L6PZfSi_.AyE_3t7t7R**0o#DgR4';
const THIRD = 'LGF5]+Yk^6#M@-5c,1J5@[or[Q6.';

describe('averageColor', () => {
  it('decodes the average color', () => {
    expect(averageColor(FIRST)).toBe('#979695');
    expect(averageColor(SECOND)).toBe('#ddd9d5');
    expect(averageColor(THIRD)).toBe('#837e98');
  });

  it('refuses what is not a BlurHash', () => {
    expect(averageColor(null)).toBeNull();
    expect(averageColor('')).toBeNull();
    expect(averageColor('abc')).toBeNull();
    // One character short: the length no longer fits the size the first character names.
    expect(averageColor(FIRST.slice(0, -1))).toBeNull();
    expect(averageColor(FIRST.slice(1))).toBeNull();
    // A character outside the alphabet, in the color and after it.
    expect(averageColor(`${FIRST.slice(0, 3)}"${FIRST.slice(4)}`)).toBeNull();
    expect(averageColor(`${FIRST.slice(0, 12)}"${FIRST.slice(13)}`)).toBeNull();
  });

  it('reads the size from the first character', () => {
    // One component each way: six characters, and nothing after the color.
    expect(averageColor('00TSUA')).not.toBeNull();
    expect(averageColor('00TSUA00')).toBeNull();
  });
});
