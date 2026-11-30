import { describe, expect, it } from 'vitest';
import { isEarmarkText } from './earmark-test.ts';

describe('isEarmarkText', () => {
  it.each(['EARMARK', 'EARMK', 'ERMK', 'conduit', 'EARMARKED FOR X', 'Earmk', 'via conduit'])(
    '%s matches in either field',
    (text) => {
      expect(isEarmarkText(text, null)).toBe(true);
      expect(isEarmarkText(null, text)).toBe(true);
      expect(isEarmarkText('CONTRIBUTION', text)).toBe(true);
    },
  );

  it.each(['CONTRIBUTION', 'PAC CONTRIBUTION', ''])('%j does not match', (text) => {
    expect(isEarmarkText(text, null)).toBe(false);
    expect(isEarmarkText(null, text)).toBe(false);
    expect(isEarmarkText(text, text)).toBe(false);
  });

  it('null in both fields does not match', () => {
    expect(isEarmarkText(null, null)).toBe(false);
  });
});
