// The precinct committee seats at the June 2, 2026 primary, from the Secretary of State's 2026
// election calendar as the Beaverhead County election office posts it.
import type { RulesFixture } from '../../../types.ts';
import { PRECINCT_COMMITTEE_FEMALE, PRECINCT_COMMITTEE_MALE } from './offices.ts';

const PRIMARY =
  'Tuesday, June 2 PRIMARY ELECTION First Tuesday after the first Monday in June 13-1-107';
const OPENS = 'Tuesday, February 17 Candidate filing opens – 8:00 a.m.';
const CLOSES = 'Wednesday, March 4 Candidate filing closes – 5:00 p.m. DEADLINE.';
const PRECINCT =
  "An election administrator may give notice that a party's precinct committee election will not be held in that precinct by this date.";
const PARTIES = [
  { date: '2026-06-02', kind: 'primary', party: 'democratic' },
  { date: '2026-06-02', kind: 'primary', party: 'republican' },
] as const;

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title:
      '2026 Primary and General Election Calendar, Montana Secretary of State (updated October 2025), posted by the Beaverhead County election office',
    url: 'https://beaverheadcountymt.gov/wp-content/uploads/2026/02/2026FederalElectionCalendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'b56fc20893431c027a9f8a4a295a8281db021020f43816ed8d4d6d36f6aa0a7b',
  },
  contests: [
    {
      id: 'mt-2026-precinct-committee-male-contests',
      office: PRECINCT_COMMITTEE_MALE,
      year: 2026,
      expect: PARTIES,
      quote: `${PRECINCT} … ${PRIMARY}`,
    },
    {
      id: 'mt-2026-precinct-committee-female-contests',
      office: PRECINCT_COMMITTEE_FEMALE,
      year: 2026,
      expect: PARTIES,
      quote: `${PRECINCT} … ${PRIMARY}`,
    },
  ],
  cases: [
    {
      id: 'mt-2026-primary-precinctCommitteeMale',
      office: PRECINCT_COMMITTEE_MALE,
      contest: { date: '2026-06-02', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-02-17',
          closesOn: '2026-03-04',
          closesTime: '17:00',
        },
      ],
      quote: `${OPENS} … ${CLOSES} … ${PRECINCT} … ${PRIMARY}`,
    },
    {
      id: 'mt-2026-primary-precinctCommitteeFemale',
      office: PRECINCT_COMMITTEE_FEMALE,
      contest: { date: '2026-06-02', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-02-17',
          closesOn: '2026-03-04',
          closesTime: '17:00',
        },
      ],
      quote: `${OPENS} … ${CLOSES} … ${PRECINCT} … ${PRIMARY}`,
    },
  ],
};
