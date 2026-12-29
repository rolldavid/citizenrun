import { describe, expect, it } from 'vitest';
import { englishT } from '../i18n/format/english-t.fixtures.ts';
import { holdersNotKnownText, saysSeatsNotKnown, seatsNotKnown } from './seats-known.ts';

describe('seatsNotKnown', () => {
  it('is true only where the answer says so', () => {
    expect(seatsNotKnown({ seatsKnown: false })).toBe(true);
    expect(seatsNotKnown({ seatsKnown: true })).toBe(false);
    // An older server sends no such field.
    expect(seatsNotKnown({})).toBe(false);
  });
});

describe('saysSeatsNotKnown', () => {
  const office = { placeholder: false, endedOn: null, seatsKnown: false, officeholders: [] };

  it('is said of every office whose number of seats is not known', () => {
    expect(saysSeatsNotKnown(office)).toBe(true);
    expect(saysSeatsNotKnown({ ...office, seatsKnown: true })).toBe(false);
  });

  it('is said of a placeholder only beside a holder, or once its government has ended', () => {
    const placeholder = { ...office, placeholder: true };
    expect(saysSeatsNotKnown(placeholder)).toBe(false);
    expect(saysSeatsNotKnown({ ...placeholder, officeholders: [{}] })).toBe(true);
    expect(saysSeatsNotKnown({ ...placeholder, officeholders: [{}, {}] })).toBe(true);
    expect(saysSeatsNotKnown({ ...placeholder, endedOn: '2026-06-30' })).toBe(true);
    expect(saysSeatsNotKnown({ ...placeholder, seatsKnown: true, officeholders: [{}] })).toBe(
      false,
    );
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
