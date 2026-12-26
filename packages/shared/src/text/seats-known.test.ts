import { describe, expect, it } from 'vitest';
import { englishT } from '../i18n/format/english-t.fixtures.ts';
import { holdersNotKnownText, seatsNotKnown } from './seats-known.ts';

describe('seatsNotKnown', () => {
  it('is true only where the answer says so', () => {
    expect(seatsNotKnown({ seatsKnown: false })).toBe(true);
    expect(seatsNotKnown({ seatsKnown: true })).toBe(false);
    // An older server sends no such field.
    expect(seatsNotKnown({})).toBe(false);
  });
});

describe('holdersNotKnownText', () => {
  const t = englishT();

  it('counts the holders, and says it plainly of an office of one', () => {
    expect(holdersNotKnownText({ seats: 7 }, 3, t)).toBe('3 holders not known yet');
    expect(holdersNotKnownText({ seats: 7 }, 1, t)).toBe('1 holder not known yet');
    expect(holdersNotKnownText({ seats: 1 }, 1, t)).toBe('Holder not known yet');
    // One seat is only what is on file where the number of seats is not known.
    expect(holdersNotKnownText({ seats: 1, seatsKnown: false }, 1, t)).toBe(
      '1 holder not known yet',
    );
    expect(holdersNotKnownText({ seats: 1 }, 0, t)).toBeNull();
  });
});
