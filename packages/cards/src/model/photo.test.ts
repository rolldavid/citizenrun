import { describe, expect, it } from 'vitest';
import { isEligiblePhoto } from './photo.ts';

describe('isEligiblePhoto', () => {
  it('accepts a 4:5 photo 320 wide', () => {
    expect(isEligiblePhoto({ width: 320, height: 400 })).toBe(true);
  });

  it('accepts the ratio bounds', () => {
    expect(isEligiblePhoto({ width: 320, height: 512 })).toBe(true);
    expect(isEligiblePhoto({ width: 400, height: 500 })).toBe(true);
  });

  it('refuses a narrow photo', () => {
    expect(isEligiblePhoto({ width: 319, height: 400 })).toBe(false);
  });

  it('refuses a square or a tall strip', () => {
    expect(isEligiblePhoto({ width: 400, height: 400 })).toBe(false);
    expect(isEligiblePhoto({ width: 320, height: 520 })).toBe(false);
  });

  it('refuses a photo with no size', () => {
    expect(isEligiblePhoto({ width: null, height: 400 })).toBe(false);
    expect(isEligiblePhoto({ width: 320, height: null })).toBe(false);
  });
});
