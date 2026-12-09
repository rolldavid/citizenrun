// The precinct committee seats at the May 21, 2024 primary, from the Bingham County Clerk's notice
// of filing deadline (published March 1, 2024).
import type { RulesFixture } from '../../../types.ts';
import { PRECINCT_COMMITTEEMAN } from './offices.ts';

const FILING =
  'NOTICE OF FILING DEADLINE FOR THE MAY 21, 2024 PRIMARY ELECTION NOTICE IS HEREBY GIVEN: That Declarations of Candidacy for the following Bingham County offices must be filed with the Bingham County Clerk beginning Monday, March 4, 2024, and no later than 5:00 p.m. on the March 15, 2024.';
const SEATS = 'Precinct Committeemen List of current Committeemen 2-year';
const PRIMARY = 'The Primary Election will be held 8 a.m. to 8 p.m. on May 21, 2024.';

const EXPECT = [
  {
    track: 'party_primary',
    opensOn: '2024-03-04',
    closesOn: '2024-03-15',
    closesTime: '17:00',
  },
] as const;

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title:
      'Notice of Filing Deadline for the May 21, 2024 Primary Election, Bingham County Clerk (published March 1, 2024)',
    url: 'https://www.binghamid.gov/media/Departments/Elections/Legals/2024/Candidate-Filing-for-Primary-Election-2024.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'ffef9e048e98f479c710a455e8916e70e7e6b6d92d99c2e906a926e040972c66',
  },
  contests: [],
  cases: [
    {
      id: 'id-2024-primary-precinctCommitteeman-republican',
      office: PRECINCT_COMMITTEEMAN,
      contest: { date: '2024-05-21', kind: 'primary', party: 'republican' },
      expect: EXPECT,
      quote: `${FILING} … ${SEATS} … ${PRIMARY}`,
    },
    {
      id: 'id-2024-primary-precinctCommitteeman-democratic',
      office: PRECINCT_COMMITTEEMAN,
      contest: { date: '2024-05-21', kind: 'primary', party: 'democratic' },
      expect: EXPECT,
      quote: `${FILING} … ${SEATS} … ${PRIMARY}`,
    },
  ],
};
