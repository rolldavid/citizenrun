// The precinct committee seats at the June 2, 2026 primary, from the Secretary of State's 2026
// election calendar.
import type { RulesFixture } from '../../../types.ts';
import { PRECINCT_COMMITTEEMAN } from './offices.ts';

const PRIMARY = 'June 2 PRIMARY ELECTION DAY';
const STATEMENT =
  'March 31 … Last day for party precinct committeeman and committeewoman nominees to file a statement of candidacy with their County Auditor (SDCL 12-5-4, ARSD 05:02:08:45).';

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: '2026 South Dakota Election Calendar (last updated November 5, 2025)',
    url: 'https://sdsos.gov/elections-voting/assets/2026%20Documents/2026ElectionCALENDAR.pdf',
    retrievedOn: '2026-12-04',
    sha256: '510b3f5d082bec7256b50dc8ba32d496550743fc55e1ae37dc8e28a0e0873cc8',
  },
  contests: [
    {
      id: 'sd-2026-precinct-committee-contests',
      office: PRECINCT_COMMITTEEMAN,
      year: 2026,
      expect: [{ date: '2026-06-02', kind: 'primary', party: 'republican' }],
      quote: PRIMARY,
    },
  ],
  cases: [
    {
      id: 'sd-2026-primary-precinctCommitteeman',
      office: PRECINCT_COMMITTEEMAN,
      contest: { date: '2026-06-02', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', opensOn: null, closesOn: '2026-03-31', closesTime: null }],
      quote: `${STATEMENT} … ${PRIMARY}`,
    },
  ],
};
