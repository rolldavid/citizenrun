// The precinct committeeperson filing dates of the May 21, 2024 primary, from the Secretary of
// State's County, City, and District Candidate Manual (Rev. 01/2024), as the Columbia County Clerk
// publishes it.
import type { RulesFixture } from '../../../types.ts';
import { PRECINCT_COMMITTEEPERSON } from './offices.ts';

const HOUR =
  'All filings required to be filed must be delivered to and actually received at the office of the designated officer not later than 5:00:00 pm of the day the document is due.';
const FILING =
  'Office Filing Fee First day to file Last day to file Last day to Withdraw Precinct Committeeperson None September 14, 2023 March 12, 2024 March 15, 2024';
const WRITE_IN = 'Write-In Declaration None September 14, 2023 May 21, 2024, 8 pm Not applicable';

const EXPECT = [
  {
    track: 'party_primary',
    opensOn: '2023-09-14',
    closesOn: '2024-03-12',
    closesTime: '17:00',
    withdrawalDeadline: '2024-03-15',
  },
  { track: 'write_in', closesOn: '2024-05-21', closesTime: '20:00' },
] as const;

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title:
      'County, City, and District Candidate Manual (Rev. 01/2024), Oregon Secretary of State, Elections Division, published by the Columbia County Clerk',
    url: 'https://www.columbiacountyor.gov/media/Election/Manuals/CANDIDATEcounty-city-district-candidates_1-2024.pdf',
    retrievedOn: '2026-12-09',
    sha256: '77a03b582c7d41ba65b08aaa15374ae748726659cb4448066c694808d75dd57a',
  },
  contests: [],
  cases: [
    {
      id: 'or-2024-primary-precinctCommitteeperson-democratic',
      office: PRECINCT_COMMITTEEPERSON,
      contest: { date: '2024-05-21', kind: 'primary', party: 'democratic' },
      expect: EXPECT,
      quote: `${HOUR} ${FILING} ${WRITE_IN}`,
    },
    {
      id: 'or-2024-primary-precinctCommitteeperson-republican',
      office: PRECINCT_COMMITTEEPERSON,
      contest: { date: '2024-05-21', kind: 'primary', party: 'republican' },
      expect: EXPECT,
      quote: `${HOUR} ${FILING} ${WRITE_IN}`,
    },
  ],
};
