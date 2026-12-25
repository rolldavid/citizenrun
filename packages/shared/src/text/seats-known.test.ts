import { describe, expect, it } from 'vitest';
import { seatsNotKnown } from './seats-known.ts';

describe('seatsNotKnown', () => {
  it('is true only where the answer says so', () => {
    expect(seatsNotKnown({ seatsKnown: false })).toBe(true);
    expect(seatsNotKnown({ seatsKnown: true })).toBe(false);
    // An older server sends no such field.
    expect(seatsNotKnown({})).toBe(false);
  });
});
