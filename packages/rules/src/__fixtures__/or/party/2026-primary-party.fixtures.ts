// The precinct committeeperson filing dates of the May 19, 2026 primary, from the Secretary of
// State's County, City, and District Candidate Manual (Rev. 11/2025).
import type { RulesFixture } from '../../../types.ts';
import { PRECINCT_COMMITTEEPERSON } from './offices.ts';

const HOUR =
  'All filings required to be filed must be delivered to and actually received at the office of the designated officer not later than 5:00:00 pm on the applicable filing deadline.';
const FILING =
  'Office Filing Fee First day to file Last day to file Last day to Withdraw Precinct Committeeperson None September 11, 2025 March 10, 2026 March 13, 2026';
const WRITE_IN = 'Write-In Declaration None September 11, 2025 May 19, 2026, 8 pm Not applicable';

const EXPECT = [
  {
    track: 'party_primary',
    opensOn: '2025-09-11',
    closesOn: '2026-03-10',
    closesTime: '17:00',
    withdrawalDeadline: '2026-03-13',
  },
  { track: 'write_in', closesOn: '2026-05-19', closesTime: '20:00' },
] as const;

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title:
      'County, City, and District Candidate Manual (Rev. 11/2025), Oregon Secretary of State, Elections Division',
    url: 'https://sos.oregon.gov/elections/Documents/county-city-district-candidates.pdf',
    retrievedOn: '2026-12-09',
    sha256: '657d55c7e3e33f12ab0683eab4f9cd08ef3632040bc8cfa21ffbccbb6b8b458a',
  },
  contests: [],
  cases: [
    {
      id: 'or-2026-primary-precinctCommitteeperson-democratic',
      office: PRECINCT_COMMITTEEPERSON,
      contest: { date: '2026-05-19', kind: 'primary', party: 'democratic' },
      expect: EXPECT,
      quote: `${HOUR} ${FILING} ${WRITE_IN}`,
    },
    {
      id: 'or-2026-primary-precinctCommitteeperson-republican',
      office: PRECINCT_COMMITTEEPERSON,
      contest: { date: '2026-05-19', kind: 'primary', party: 'republican' },
      expect: EXPECT,
      quote: `${HOUR} ${FILING} ${WRITE_IN}`,
    },
  ],
};
