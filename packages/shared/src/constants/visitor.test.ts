import { describe, expect, it } from 'vitest';
import { zipOf } from './visitor.ts';

describe('zipOf', () => {
  it('reads a five-digit code, with or without its extension', () => {
    expect(zipOf('00034')).toBe('00034');
    expect(zipOf(' 00034 ')).toBe('00034');
    expect(zipOf('00034-1234')).toBe('00034');
  });

  it('any other text is not a ZIP code', () => {
    for (const text of ['', '0003', '000341', '00034-12', 'city 00034', '00034 clerk', '٠٠٠٣٤']) {
      expect(zipOf(text), text).toBeNull();
    }
  });
});
