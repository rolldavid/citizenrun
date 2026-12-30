import { LANDING_CLOSE_WORD } from '@citizenrun/shared/landing';
import { describe, expect, it } from 'vitest';

import { closeBy } from './close-by';

const HERO = 56;

describe('the size of the last headline', () => {
  it('is that of its role where the longest word has room', () => {
    expect(closeBy(358, HERO, 1)).toBe(1);
    expect(closeBy(704, 72, 1.3)).toBe(1);
  });

  it('shrinks to the room on a small phone and with large text, which stops growing at its cap', () => {
    for (const [room, scale, drawn] of [
      [288, 1, 1],
      [358, 1.3, 1.3],
      [358, 2, 1.3],
    ] as const) {
      const by = closeBy(room, HERO, scale);
      expect(by).toBeLessThan(1);
      expect(LANDING_CLOSE_WORD * HERO * drawn * by).toBeCloseTo(room, 5);
    }
  });
});
