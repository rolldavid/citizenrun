// The November 7, 2023 regular local election: the Santa Fe County Clerk's "2023 Regular Local
// Election Important Dates and Information" (the county clerk is the filing officer for the
// election, 1-1-5.9). The Secretary of State's own 2023 candidate guide is no longer at its link
// (404), and the Bernalillo County Clerk's copy of the proclamation refused the request (403). The
// page states no hour for the write-in filing day and no election date, so neither is a fixture.
import type { RulesFixture } from '../../../types.ts';
import { SSCAFCA_DIRECTORS, WATER_AND_SANITATION_DIRECTORS } from './offices.ts';

const FILING_DAY =
  'August 29, 2023 - Candidate Filing Day- All candidates will file a Declaration of Candidacy at the County Clerk’s Office between 9:00 am - 5:00 pm.';
const WITHDRAWAL_AND_WRITE_IN_DAY =
  'September 5, 2023 - Last day for Candidates to withdraw from the Regular Local Election, filing day for Write-in Candidates.';

const CONTEST = { date: '2023-11-07', kind: 'general', party: null } as const;
const EXPECT = [
  {
    track: 'nonpartisan',
    opensOn: '2023-08-29',
    closesOn: '2023-08-29',
    closesTime: '17:00',
    withdrawalDeadline: '2023-09-05',
  },
  { track: 'write_in', opensOn: '2023-09-05', closesOn: '2023-09-05' },
] as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'Santa Fe County Clerk: 2023 Regular Local Election, Important Dates and Information',
    url: 'https://www.santafecountynm.gov/uploads/documents/2023_RLE_Candidate_Guide_4.pdf',
    retrievedOn: '2026-12-07',
    sha256: '793704143f6b4c0b5cbda00c4b8427ec5be1390e33746d24d5ceb34db5bae201',
  },
  contests: [],
  cases: [
    {
      id: 'nm-2023-local-waterAndSanitation',
      office: WATER_AND_SANITATION_DIRECTORS,
      contest: CONTEST,
      expect: EXPECT,
      quote: `${FILING_DAY} … ${WITHDRAWAL_AND_WRITE_IN_DAY}`,
    },
    {
      id: 'nm-2023-local-sscafca',
      office: SSCAFCA_DIRECTORS,
      contest: CONTEST,
      expect: EXPECT,
      quote: `${FILING_DAY} … ${WITHDRAWAL_AND_WRITE_IN_DAY}`,
    },
  ],
};
