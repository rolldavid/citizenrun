// The precinct committee seats at the June 4, 2024 primary, from the Secretary of State's 2024
// election calendar as the Jefferson County election office posts it.
import type { RulesFixture } from '../../../types.ts';
import { PRECINCT_COMMITTEE_FEMALE, PRECINCT_COMMITTEE_MALE } from './offices.ts';

const PRIMARY = 'June 4 PRIMARY ELECTION 13-1-107';
const OPENS = 'January 11 Candidate Filing opens 13-10-201(7)';
const CLOSES = 'March 11 Candidate Filing closes – 5:00pm';
const PRECINCT =
  'By April 1 Election administrators determine whether parties’ precinct committee representative elections need to be held. 13-38-201';
const PARTIES = [
  { date: '2024-06-04', kind: 'primary', party: 'democratic' },
  { date: '2024-06-04', kind: 'primary', party: 'republican' },
] as const;

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title:
      '2024 Primary and General Election Calendar, Montana Secretary of State (updated September 18, 2023), posted by the Jefferson County election office',
    url: 'https://jeffersoncounty-mt.gov/wp-content/uploads/2024-Primary-General-Election-Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'bbcd006aec9515e15b3362d44b98b0712e0767462ee2b1bbc9662a203e1223cd',
  },
  contests: [
    {
      id: 'mt-2024-precinct-committee-male-contests',
      office: PRECINCT_COMMITTEE_MALE,
      year: 2024,
      expect: PARTIES,
      quote: `${PRECINCT} … ${PRIMARY}`,
    },
    {
      id: 'mt-2024-precinct-committee-female-contests',
      office: PRECINCT_COMMITTEE_FEMALE,
      year: 2024,
      expect: PARTIES,
      quote: `${PRECINCT} … ${PRIMARY}`,
    },
  ],
  cases: [
    {
      id: 'mt-2024-primary-precinctCommitteeMale',
      office: PRECINCT_COMMITTEE_MALE,
      contest: { date: '2024-06-04', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-01-11',
          closesOn: '2024-03-11',
          closesTime: '17:00',
        },
      ],
      quote: `${OPENS} … ${CLOSES} … ${PRECINCT} … ${PRIMARY}`,
    },
    {
      id: 'mt-2024-primary-precinctCommitteeFemale',
      office: PRECINCT_COMMITTEE_FEMALE,
      contest: { date: '2024-06-04', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-01-11',
          closesOn: '2024-03-11',
          closesTime: '17:00',
        },
      ],
      quote: `${OPENS} … ${CLOSES} … ${PRECINCT} … ${PRIMARY}`,
    },
  ],
};
