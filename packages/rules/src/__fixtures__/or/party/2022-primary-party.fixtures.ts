// The precinct committeeperson filing dates of the May 17, 2022 primary, from the Secretary of
// State's County, City, and District Candidate Manual (Rev. 09/2021), as filed with Temporary
// Administrative Order ELECT 6-2021 in the Secretary of State's records.
import type { RulesFixture } from '../../../types.ts';
import { PRECINCT_COMMITTEEPERSON } from './offices.ts';

const FILING =
  'Office Filing Fee First day to file Last day to file Last day to Withdraw Precinct Committeeperson None *September 9, 2021 March 8, 2022 March 11, 2022';
const WRITE_IN = 'Write-In Declaration None *September 9, 2021 May 17, 2022, 8 pm Not applicable';

const EXPECT = [
  {
    track: 'party_primary',
    opensOn: '2021-09-09',
    closesOn: '2022-03-08',
    withdrawalDeadline: '2022-03-11',
  },
  { track: 'write_in', closesOn: '2022-05-17', closesTime: '20:00' },
] as const;

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title:
      'County, City, and District Candidate Manual (Rev. 09/2021), Oregon Secretary of State, Elections Division, filed with Temporary Administrative Order ELECT 6-2021',
    url: 'https://records.sos.state.or.us/ORSOSWebDrawer/Record/8581117/File/document',
    retrievedOn: '2026-12-09',
    sha256: 'fd536d2f34f6277b613fb7fbac5d01bc0552452a88f5abb06ead77ef5c362706',
  },
  contests: [],
  cases: [
    {
      id: 'or-2022-primary-precinctCommitteeperson-democratic',
      office: PRECINCT_COMMITTEEPERSON,
      contest: { date: '2022-05-17', kind: 'primary', party: 'democratic' },
      expect: EXPECT,
      quote: `${FILING} ${WRITE_IN}`,
    },
    {
      id: 'or-2022-primary-precinctCommitteeperson-republican',
      office: PRECINCT_COMMITTEEPERSON,
      contest: { date: '2022-05-17', kind: 'primary', party: 'republican' },
      expect: EXPECT,
      quote: `${FILING} ${WRITE_IN}`,
    },
  ],
};
