// The 2026 primary and general election of the circuit and associate circuit judges elected on the
// party ballot, as the Missouri Secretary of State's 2026 Missouri Election Calendar publishes them on
// its own host (PIPE-rules-fixtures). The primary's parties are the three established parties the
// Secretary of State names for the 2026 primary.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { ASSOCIATE_JUDGE, CIRCUIT_36_JUDGE } from './offices.ts';

const PRIMARY =
  'August 4, 2026 Primary Election July 8, 2026 February 24, 2026 March 31, 2026 May 26, 2026';
const GENERAL = 'November 3, 2026 General Election';
const PETITION =
  'The final date for new party and independent candidates to submit their petitions to the Secretary of State is 5:00 p.m., July 27, 2026.';
const COUNTY_PETITION =
  'Independent candidates for county offices and those wishing to form a new party within a county must submit their petition to the local election authority (county clerk or election board) by 5:00 p.m., July 27, 2026.';

const CONTESTS_2026: readonly ContestRef[] = [
  { date: '2026-08-04', kind: 'primary', party: 'democratic' },
  { date: '2026-08-04', kind: 'primary', party: 'libertarian' },
  { date: '2026-08-04', kind: 'primary', party: 'republican' },
  { date: '2026-11-03', kind: 'general', party: null },
];

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State, 2026 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2026cal',
    retrievedOn: '2026-12-07',
    sha256: '798903ca5ca73da580c2a20f2fc5233279716d7fdbb03bf03edd16b71ddb7e67',
  },
  contests: [
    {
      id: 'mo-2026-circuit-contests',
      office: CIRCUIT_36_JUDGE,
      year: 2026,
      expect: CONTESTS_2026,
      quote: `${PRIMARY} … ${GENERAL}`,
    },
    {
      id: 'mo-2026-associate-contests',
      office: ASSOCIATE_JUDGE,
      year: 2026,
      expect: CONTESTS_2026,
      quote: `${PRIMARY} … ${GENERAL}`,
    },
  ],
  cases: [
    {
      id: 'mo-2026-primary-circuit',
      office: CIRCUIT_36_JUDGE,
      contest: { date: '2026-08-04', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', opensOn: '2026-02-24', closesOn: '2026-03-31' }],
      quote: PRIMARY,
    },
    {
      id: 'mo-2026-general-circuit',
      office: CIRCUIT_36_JUDGE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2026-07-27',
          petitionDue: '2026-07-27',
          closesTime: '17:00',
        },
      ],
      quote: PETITION,
    },
    {
      id: 'mo-2026-primary-associate',
      office: ASSOCIATE_JUDGE,
      contest: { date: '2026-08-04', kind: 'primary', party: 'libertarian' },
      expect: [{ track: 'party_primary', opensOn: '2026-02-24', closesOn: '2026-03-31' }],
      quote: PRIMARY,
    },
    {
      id: 'mo-2026-general-associate',
      office: ASSOCIATE_JUDGE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2026-07-27',
          petitionDue: '2026-07-27',
          closesTime: '17:00',
        },
      ],
      quote: COUNTY_PETITION,
    },
  ],
};
