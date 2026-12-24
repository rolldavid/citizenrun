import { describe, expect, it } from 'vitest';
import { mayLinkContact } from './official-links.ts';

describe('mayLinkContact', () => {
  const may = (officeTypeId: string, title: string, jurisdictionName = 'Alder city'): boolean =>
    mayLinkContact({ officeTypeId, title, jurisdictionName });

  it('is false for every type that holds judges or prosecutors, whatever the title', () => {
    for (const type of [
      'attorney-general',
      'district-attorney',
      'justice-of-the-peace',
      'state-appellate-judge',
      'trial-judge',
    ]) {
      expect(may(type, 'Seat 3'), type).toBe(false);
    }
  });

  it('is false for a judge or a prosecutor in a mixed type, by the title', () => {
    for (const title of [
      'Alder City Attorney',
      'Alder City Prosecutor',
      'Alder city Prosecuting Attorney',
      'Municipal Judge',
      'Chief Magistrate',
      'Solicitor',
    ]) {
      expect(may('city-officer', title), title).toBe(false);
    }
  });

  it('is true for every other office, in a place whose name has such a word too', () => {
    expect(may('mayor', 'Alder city Mayor')).toBe(true);
    expect(may('county-clerk', 'Clerk of the District Court', 'Wren County')).toBe(true);
    expect(may('city-officer', 'Justice village Clerk', 'Justice village')).toBe(true);
    expect(may('water-district-board', 'Judgetown Water District Board', 'Judgetown Water')).toBe(
      true,
    );
  });
});
