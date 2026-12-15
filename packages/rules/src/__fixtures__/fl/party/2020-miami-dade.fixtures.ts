// 2020: each party's executive committee members in Miami-Dade County qualify from noon of Monday
// June 8 to noon of Friday June 12 (the 71st and 67th days before the August 18 primary), from the
// Miami-Dade County Elections Department's 2020 qualifying summary (an archived copy of its own
// file, D-955).
import type { RulesFixture } from '../../../types.ts';
import { MIAMI_DADE_2020, PRECINCT_COMMITTEE } from './offices.ts';

const QUOTES = {
  republican:
    'REPUBLICAN EXECUTIVE COMMITTEEMAN/ WOMAN (Partisan, District Seats) 4 years (12/01/20 - 12/01/24) Monday, 06/08/20 (noon) through Friday, 06/12/20 (noon)',
  democratic:
    'DEMOCRATIC EXECUTIVE COMMITTEEMAN/ WOMAN (Partisan, Precinct Seats) 4 years (12/01/20 - 12/01/24) Monday, 06/08/20 (noon) through Friday, 06/12/20 (noon)',
} as const;

const TRACKS = [
  { track: 'party_primary', opensOn: '2020-06-08', closesOn: '2020-06-12', closesTime: '12:00' },
] as const;

export const fixture: RulesFixture = {
  state: 'FL',
  source: MIAMI_DADE_2020,
  contests: [],
  cases: (['democratic', 'republican'] as const).map((party) => ({
    id: `fl-party-2020-executive-committee-${party}`,
    office: PRECINCT_COMMITTEE,
    contest: { date: '2020-08-18', kind: 'primary', party },
    expect: TRACKS,
    quote: `SUMMARY OF 2020 QUALIFYING INFORMATION FOR MIAMI-DADE COUNTY CANDIDATES … ${QUOTES[party]}`,
  })),
};
