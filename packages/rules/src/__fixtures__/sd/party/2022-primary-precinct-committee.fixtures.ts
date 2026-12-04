// The precinct committee seats at the June 7, 2022 primary, from the Secretary of State's 2022
// election calendar.
import type { RulesFixture } from '../../../types.ts';
import { PRECINCT_COMMITTEEMAN } from './offices.ts';

const PRIMARY = 'June 7 PRIMARY ELECTION DAY';
const STATEMENT =
  'March 29 … Last day nominees for party precinct committeeman and committeewoman may file statement of candidacy with the county auditor. (ARSD 05:02:08:45, SDCL 12-5-4)';

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: '2022 South Dakota Election Calendar',
    url: 'https://sdsos.gov/elections-voting/assets/Archive/2022%20Assets/2022ElectionCALENDAR.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'd86053df06894dc95bf343ea178996b4380a5a6ef7616f1a5e571595a9ef44f5',
  },
  contests: [
    {
      id: 'sd-2022-precinct-committee-contests',
      office: PRECINCT_COMMITTEEMAN,
      year: 2022,
      expect: [{ date: '2022-06-07', kind: 'primary', party: 'republican' }],
      quote: PRIMARY,
    },
  ],
  cases: [
    {
      id: 'sd-2022-primary-precinctCommitteeman',
      office: PRECINCT_COMMITTEEMAN,
      contest: { date: '2022-06-07', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', opensOn: null, closesOn: '2022-03-29', closesTime: null }],
      quote: `${STATEMENT} … ${PRIMARY}`,
    },
  ],
};
