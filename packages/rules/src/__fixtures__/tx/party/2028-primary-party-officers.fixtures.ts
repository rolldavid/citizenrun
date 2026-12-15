// County and precinct chairs at the March 7, 2028 general primary and its May 23 runoff, from the
// Secretary of State's published 2028 dates (D-380).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2028, COUNTY_CHAIR, PRECINCT_CHAIR, PRIMARY_PARTIES } from './offices.ts';

const ELECTED =
  'Tuesday, March 7, 2028 - Primary Election … Tuesday, May 23, 2028 – Primary Runoff Election';
const PRECINCT_CHAIR_OPENS =
  'First day to file for a place on the Primary ballot for precinct chair candidates. Tuesday, September 14, 2027';
const COUNTY_CHAIR_OPENS =
  'First day to file for all other candidates for offices that are regularly scheduled to be on the Primary ballot; first day for independent candidates to file declaration of intent. Saturday, November 13, 2027';
const CLOSES =
  'Filing deadline for primary candidates; filing deadline for independent candidates to file declaration of intent. Monday, December 13, 2027 at 6:00 PM';

const CONTESTS = [
  ...PRIMARY_PARTIES.map((party) => ({ date: '2028-03-07', kind: 'primary', party }) as const),
  ...PRIMARY_PARTIES.map(
    (party) => ({ date: '2028-05-23', kind: 'primary_runoff', party }) as const,
  ),
];

export const fixture: RulesFixture = {
  state: 'TX',
  source: CALENDAR_2028,
  contests: [
    {
      id: 'tx-2028-precinct-chair-contests',
      office: PRECINCT_CHAIR,
      year: 2028,
      expect: CONTESTS,
      quote: ELECTED,
    },
    {
      id: 'tx-2028-county-chair-contests',
      office: COUNTY_CHAIR,
      year: 2028,
      expect: CONTESTS,
      quote: ELECTED,
    },
  ],
  cases: PRIMARY_PARTIES.flatMap((party) => [
    {
      id: `tx-2028-${party}-precinct-chair`,
      office: PRECINCT_CHAIR,
      contest: { date: '2028-03-07', kind: 'primary', party },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2027-09-14',
          closesOn: '2027-12-13',
          closesTime: '18:00',
        },
      ],
      quote: `${PRECINCT_CHAIR_OPENS} … ${CLOSES}`,
    },
    {
      id: `tx-2028-${party}-county-chair`,
      office: COUNTY_CHAIR,
      contest: { date: '2028-03-07', kind: 'primary', party },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2027-11-13',
          closesOn: '2027-12-13',
          closesTime: '18:00',
        },
      ],
      quote: `${COUNTY_CHAIR_OPENS} … ${CLOSES}`,
    },
  ]),
};
