// The 2022 primary and general election of the circuit and associate circuit judges elected on the
// party ballot, as the Missouri Secretary of State's 2022 Missouri Election Calendar publishes them on
// its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { ASSOCIATE_JUDGE, CIRCUIT_1_JUDGE } from './offices.ts';

const PRIMARY =
  'August 2, 2022 Primary Election July 6, 2022 February 22, 2022 March 29, 2022 May 24, 2022';
const PETITION =
  'The final date for new party and independent candidates to submit their petitions to the Secretary of State is 5:00 p.m., August 1, 2022.';
const COUNTY_PETITION =
  'Independent candidates for county offices and those wishing to form a new party within a county must submit their petition to the local election authority (county clerk or election board) by 5:00 p.m., August 1, 2022.';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State, 2022 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2022cal',
    retrievedOn: '2026-12-07',
    sha256: '1cbf73836b609c8191b5149bf72506e6c0d91247f1fd996872b16a8f056d5f5e',
  },
  contests: [],
  cases: [
    {
      id: 'mo-2022-primary-circuit',
      office: CIRCUIT_1_JUDGE,
      contest: { date: '2022-08-02', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', opensOn: '2022-02-22', closesOn: '2022-03-29' }],
      quote: PRIMARY,
    },
    {
      id: 'mo-2022-general-circuit',
      office: CIRCUIT_1_JUDGE,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2022-08-01',
          petitionDue: '2022-08-01',
          closesTime: '17:00',
        },
      ],
      quote: PETITION,
    },
    {
      id: 'mo-2022-primary-associate',
      office: ASSOCIATE_JUDGE,
      contest: { date: '2022-08-02', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', opensOn: '2022-02-22', closesOn: '2022-03-29' }],
      quote: PRIMARY,
    },
    {
      id: 'mo-2022-general-associate',
      office: ASSOCIATE_JUDGE,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2022-08-01',
          petitionDue: '2022-08-01',
          closesTime: '17:00',
        },
      ],
      quote: COUNTY_PETITION,
    },
  ],
};
