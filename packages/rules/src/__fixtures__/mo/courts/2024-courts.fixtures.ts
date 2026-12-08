// The 2024 primary and general election of the circuit and associate circuit judges elected on the
// party ballot, as the Missouri Secretary of State's 2024 Missouri Election Calendar publishes them on
// its own host (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CIRCUIT_2_JUDGE, ST_CHARLES_ASSOCIATE_2015 } from './offices.ts';

const PRIMARY =
  'August 6, 2024 Primary Election July 10, 2024 February 27, 2024 March 26, 2024 May 28, 2024';
const PETITION =
  'The final date for new party and independent candidates to submit their petitions to the Secretary of State is 5:00 p.m., July 29, 2024.';
const COUNTY_PETITION =
  'Independent candidates for county offices and those wishing to form a new party within a county must submit their petition to the local election authority (county clerk or election board) by 5:00 p.m., July 29, 2024.';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State, 2024 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2024cal',
    retrievedOn: '2026-12-07',
    sha256: '336eda247dd2730fe0f0d19a4bdbf2a1f2f58f033cbee9abb2858174ee9e80cc',
  },
  contests: [],
  cases: [
    {
      id: 'mo-2024-primary-circuit',
      office: CIRCUIT_2_JUDGE,
      contest: { date: '2024-08-06', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', opensOn: '2024-02-27', closesOn: '2024-03-26' }],
      quote: PRIMARY,
    },
    {
      id: 'mo-2024-general-circuit',
      office: CIRCUIT_2_JUDGE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2024-07-29',
          petitionDue: '2024-07-29',
          closesTime: '17:00',
        },
      ],
      quote: PETITION,
    },
    {
      id: 'mo-2024-primary-associate',
      office: ST_CHARLES_ASSOCIATE_2015,
      contest: { date: '2024-08-06', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', opensOn: '2024-02-27', closesOn: '2024-03-26' }],
      quote: PRIMARY,
    },
    {
      id: 'mo-2024-general-associate',
      office: ST_CHARLES_ASSOCIATE_2015,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2024-07-29',
          petitionDue: '2024-07-29',
          closesTime: '17:00',
        },
      ],
      quote: COUNTY_PETITION,
    },
  ],
};
