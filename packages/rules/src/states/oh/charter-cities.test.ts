// The charter cities' council years (oh_city_charter): every expected date is worked by hand from
// R.C. 3501.01 (the first Tuesday after the first Monday of May and of November) and the years the
// cited texts name, never computed by the code under test.
import { describe, expect, it } from 'vitest';
import type { OfficeRef } from '../../types.ts';
import { ohRules } from '../oh.ts';
import { CHARTER_KEY_CYCLES, OH_CITY_CHARTER } from './charter-cities.ts';

function office(templateKey: string, officeTypeId = 'city-council'): OfficeRef {
  return {
    state: 'OH',
    templateKey,
    officeTypeId,
    jurisdictionKind: 'city',
    countyGeoid: '39049',
    partisan: false,
    schedule: OH_CITY_CHARTER,
    trackSet: OH_CITY_CHARTER,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: 933_263,
    derivedCycle: null,
  };
}

function contests(templateKey: string, year: number): [string, string, string | null][] {
  return ohRules
    .contests({ office: office(templateKey), year })
    .map((c) => [c.date, c.kind, c.party]);
}

describe('Ohio charter cities', () => {
  it('the module serves the schedule and the track set', () => {
    expect(ohRules.schedules).toContain('oh_city_charter');
    expect(ohRules.trackSets).toContain('oh_city_charter');
  });

  it('Columbus districts 2, 5, 6, 8 and 9 are elected in 2027 and every fourth year', () => {
    for (const n of [2, 5, 6, 8, 9]) {
      const key = `columbus-council-district-${String(n)}`;
      expect(contests(key, 2027), key).toEqual([
        ['2027-05-04', 'primary', null],
        ['2027-11-02', 'general', null],
      ]);
      expect(contests(key, 2029), key).toEqual([]);
      expect(contests(key, 2031), key).toEqual([
        ['2031-05-06', 'primary', null],
        ['2031-11-04', 'general', null],
      ]);
      // The 2023 election was held under the charter's earlier text, which the table does not cite.
      expect(contests(key, 2023), key).toEqual([]);
    }
  });

  it('Columbus districts 1, 3, 4 and 7 are elected in 2029 and every fourth year', () => {
    for (const n of [1, 3, 4, 7]) {
      const key = `columbus-council-district-${String(n)}`;
      expect(contests(key, 2025), key).toEqual([]);
      expect(contests(key, 2027), key).toEqual([]);
      expect(contests(key, 2029), key).toEqual([
        ['2029-05-08', 'primary', null],
        ['2029-11-06', 'general', null],
      ]);
      expect(contests(key, 2033), key).toEqual([
        ['2033-05-03', 'primary', null],
        ['2033-11-08', 'general', null],
      ]);
    }
  });

  it('the Columbus at-large seats are elected in 2027 and 2029, each pair every fourth year', () => {
    expect(contests('columbus-council-at-large', 2027)).toEqual([
      ['2027-05-04', 'primary', null],
      ['2027-11-02', 'general', null],
    ]);
    expect(contests('columbus-council-at-large', 2028)).toEqual([]);
    expect(contests('columbus-council-at-large', 2029)).toEqual([
      ['2029-05-08', 'primary', null],
      ['2029-11-06', 'general', null],
    ]);
    expect(contests('columbus-council-at-large', 2025)).toEqual([]);
  });

  it('each general cites the text that names its year', () => {
    const general2027 = ohRules
      .contests({ office: office('columbus-council-district-9'), year: 2027 })
      .find((c) => c.kind === 'general');
    expect(general2027?.dateCitation.quote).toBe(
      'In addition to contests for districts 2, 5, 6, 8, and 9, at the primary election in 2027, candidates for council shall be nominated to represent two at-large council seats.',
    );
    const primary2029 = ohRules
      .contests({ office: office('columbus-council-district-3'), year: 2029 })
      .find((c) => c.kind === 'primary');
    // The primary's date is the Revised Code's regular primary day.
    expect(primary2029?.dateCitation.citation).toBe('R.C. 3501.01(E)(1)');
    const cleveland = ohRules
      .contests({ office: office('cleveland-council-ward'), year: 2025 })
      .find((c) => c.kind === 'general');
    expect(cleveland?.dateCitation.quote).toBe(
      'All Council seats will be up for election in the 2025 General Election.',
    );
  });

  it('Cleveland wards are elected in 2025 and every fourth year, with no primary given', () => {
    expect(contests('cleveland-council-ward', 2025)).toEqual([['2025-11-04', 'general', null]]);
    expect(contests('cleveland-council-ward', 2027)).toEqual([]);
    expect(contests('cleveland-council-ward', 2029)).toEqual([['2029-11-06', 'general', null]]);
  });

  it('a key no cited text names has no contest in any year', () => {
    for (const key of ['toledo-council-district', 'toledo-council-at-large', 'akron-council']) {
      for (let year = 2024; year <= 2032; year += 1) {
        expect(contests(key, year), `${key} ${String(year)}`).toEqual([]);
      }
    }
    expect(CHARTER_KEY_CYCLES.has('toledo-council-district')).toBe(false);
  });

  it('the track set gives no filing track, and the canvass ends on the 21st day', () => {
    const contest = { date: '2027-11-02', kind: 'general', party: null } as const;
    expect(
      ohRules.filingTracks({ office: office('columbus-council-district-2'), contest }),
    ).toEqual([]);
    expect(
      ohRules.certificationDate({ office: office('columbus-council-district-2'), contest })?.value,
    ).toBe('2027-11-23');
  });
});
