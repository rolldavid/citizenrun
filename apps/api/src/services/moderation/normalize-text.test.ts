import { describe, expect, it } from 'vitest';
import { normalizeSocialText } from './normalize-text.ts';

const CONTROLS = [
  '\u202A',
  '\u202B',
  '\u202C',
  '\u202D',
  '\u202E',
  '\u2066',
  '\u2067',
  '\u2068',
  '\u2069',
];

describe('normalizeSocialText', () => {
  it('bidirectional overrides and isolates are removed', () => {
    expect(normalizeSocialText(`a${CONTROLS.join('')}b`)).toBe('ab');
    expect(normalizeSocialText('\u202Egnp.exe\u202C read me')).toBe('gnp.exe read me');
  });

  it('whitespace left after the removal becomes null', () => {
    expect(normalizeSocialText(' \u202E \u2069 ')).toBeNull();
    expect(normalizeSocialText('')).toBeNull();
    expect(normalizeSocialText(null)).toBeNull();
    expect(normalizeSocialText(undefined)).toBeNull();
  });

  it('ordinary text is unchanged', () => {
    const text =
      'Town hall at 7 tonight \u2014 bring a friend. \u00BFVienes? \u0645\u0631\u062D\u0628\u0627 \u4F60\u597D';
    expect(normalizeSocialText(text)).toBe(text);
    expect(normalizeSocialText('  padded  ')).toBe('padded');
  });
});
