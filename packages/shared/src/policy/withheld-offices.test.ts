import { describe, expect, it } from 'vitest';
import { mayLinkContact } from './withheld-offices.ts';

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

  it('is false for a judge, a prosecutor or a public defender in a mixed type, by the title', () => {
    for (const title of [
      'Alder City Attorney',
      'Alder City Prosecutor',
      'Alder city Prosecuting Attorney',
      'Municipal Judge',
      'Chief Magistrate',
      'Solicitor',
      'Chancellor, Part 2',
      'Corporation Counsel',
      'County Referee',
      'Public Defender',
    ]) {
      expect(may('city-officer', title), title).toBe(false);
    }
  });

  it('is true for every other office, in a place whose name has such a word too', () => {
    expect(may('mayor', 'Alder city Mayor')).toBe(true);
    expect(may('county-clerk', 'Clerk of the District Court', 'Wren County')).toBe(true);
    expect(may('school-board', 'Trustee, Chancellor District 3')).toBe(true);
    expect(may('city-officer', 'Justice village Clerk', 'Justice village')).toBe(true);
    expect(may('water-district-board', 'Judgetown Water District Board', 'Judgetown Water')).toBe(
      true,
    );
  });
});
