import { describe, expect, it } from 'vitest';
import { validOutline } from './valid-outline.ts';

const RECTANGLE = 'M0 0 L1000 0 L1000 500 L0 500 Z';

describe('validOutline', () => {
  it('valid outlines', () => {
    expect(validOutline(RECTANGLE)).toBe(true);
    expect(validOutline('m0 0 l10 0 h5 v-5.5 z')).toBe(true);

    expect(validOutline(`${RECTANGLE}<script>`)).toBe(false);
    expect(validOutline(`${RECTANGLE}" onload="x`)).toBe(false);
    // A curve is no part of an outline.
    expect(validOutline('M0 0 C10 10 20 20 30 30 Z')).toBe(false);
    expect(validOutline('')).toBe(false);

    expect(validOutline(`M0 0 ${'0'.repeat(19_995)}`)).toBe(true);
    expect(validOutline(`M0 0 ${'0'.repeat(19_996)}`)).toBe(false);

    expect(validOutline(`M0 0${' L1 1'.repeat(399)}`)).toBe(true);
    expect(validOutline(`M0 0${' L1 1'.repeat(401)}`)).toBe(false);
  });
});
