import { describe, expect, it } from 'vitest';
import { AZ_LAPAZ_DISTRICT_BOARDS } from '../../sources/state-local-rosters/az-lapaz-district-boards.ts';
import { AZ_MARICOPA_SCHOOL_BOARDS } from '../../sources/state-local-rosters/az-maricopa-school-boards.ts';
import { AZ_MOHAVE_SCHOOL_BOARDS } from '../../sources/state-local-rosters/az-mohave-school-boards.ts';
import { IL_COOK_CLERK_OFFICIALS } from '../../sources/state-local-rosters/il-cook-clerk.ts';
import { AZ_PRECINCT_OFFICERS } from '../../sources/state-local-rosters/az-precinct-officers.ts';
import { AZ_UNOPPOSED_BOARDS } from '../../sources/state-local-rosters/az-unopposed-boards.ts';
import { KS_IKE_LAB_COUNTY_OFFICERS } from '../../sources/state-local-rosters/ks-ike-lab-county-officers.ts';
import {
  LOCAL_TERM_END_HOLD_DAYS,
  NO_HOLD_PAST_TERM_END,
  termEndHoldDays,
  termEndHoldDaysOfSource,
} from './local-term-hold.ts';

describe('how long a holder is kept past the end of the term', () => {
  it('is not a day for the configured no-hold lists, by their directory and by the address of a row', () => {
    const boards = [
      AZ_LAPAZ_DISTRICT_BOARDS,
      AZ_MARICOPA_SCHOOL_BOARDS,
      AZ_MOHAVE_SCHOOL_BOARDS,
      IL_COOK_CLERK_OFFICIALS,
      AZ_UNOPPOSED_BOARDS,
      AZ_PRECINCT_OFFICERS,
      KS_IKE_LAB_COUNTY_OFFICERS,
    ];
    expect(NO_HOLD_PAST_TERM_END).toEqual(
      Object.fromEntries(boards.map((source) => [source.key, source.url])),
    );
    for (const { key, url } of boards) {
      expect(termEndHoldDays(key)).toBe(0);
      expect(termEndHoldDaysOfSource(url)).toBe(0);
    }
    // As the host answers after a redirect.
    expect(termEndHoldDaysOfSource('https://www.schoolsup.org/governing-board-directory/')).toBe(0);
  });

  it('is sixty days for every other list, another page of these hosts included', () => {
    expect(LOCAL_TERM_END_HOLD_DAYS).toBe(60);
    expect(termEndHoldDays('az-maricopa-justices')).toBe(60);
    for (const url of ['https://schoolsup.org/newly-elected-gbm-2026', 'not an address', null]) {
      expect(termEndHoldDaysOfSource(url)).toBe(60);
    }
  });
});
