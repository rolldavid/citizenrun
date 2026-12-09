// The November 4, 2025 regular local election: the Secretary of State's 2025 Regular Local Election
// Candidate Guide (version 1.0, published August 1, 2025), "Regular Local Election – Important Dates".
import type { RulesFixture } from '../../../types.ts';
import { SSCAFCA_DIRECTORS, WATER_AND_SANITATION_DIRECTORS } from './offices.ts';

const ELECTION_DAY =
  'November 4, 2025: ELECTION DAY A Regular Local Election shall be held on the first (1st) Tuesday after the first (1st) Monday in November of each odd-numbered year.';
const FILING_DAY =
  'August 26, 2025: CANDIDATE FILING DAY A candidate for a position that will be filled at a local election shall file a declaration of candidacy with the proper filing officer (County Clerk’s Office, in the county where the candidate is registered to vote) between the hours of 9:00 a.m. and 5:00 p.m., on the seventieth (70) day before the date of the local election. NMSA 1978, § 1-22-7(A).';
const WRITE_IN_DAY =
  'September 2, 2025: WRITE-IN CANDIDATE FILING DAY A person desiring to be a write-in candidate for an office shall file with the proper filing officer a declaration of candidacy. The declaration shall be filed between 9:00 a.m. and 5:00 p.m. on the sixty-third (63) day preceding the date of the election.';
const WITHDRAWAL_DAY =
  'September 2, 2025: LAST DAY TO WITHDRAW A candidate seeking to withdraw from a local election shall withdraw no later than the sixty-third (63) day before that election by filing a signed and notarized statement of withdrawal with the proper filing officer. NMSA 1978, § 1-10-6(D).';

const CONTEST = { date: '2025-11-04', kind: 'general', party: null } as const;
const EXPECT = [
  {
    track: 'nonpartisan',
    opensOn: '2025-08-26',
    closesOn: '2025-08-26',
    closesTime: '17:00',
    withdrawalDeadline: '2025-09-02',
  },
  { track: 'write_in', opensOn: '2025-09-02', closesOn: '2025-09-02', closesTime: '17:00' },
] as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'New Mexico Secretary of State: 2025 Regular Local Election Candidate Guide (version 1.0, August 1, 2025)',
    url: 'https://www.sos.nm.gov/wp-content/uploads/2025/08/2025-Regular-Local-Election-Candidate-Guide.pdf',
    retrievedOn: '2026-12-07',
    sha256: '6171458844e1099b982cbce356c5acb6d0b079b41411b6cd8de3e3818f04b954',
  },
  contests: [
    {
      id: 'nm-2025-local-contests-waterAndSanitation',
      office: WATER_AND_SANITATION_DIRECTORS,
      year: 2025,
      expect: [CONTEST],
      quote: ELECTION_DAY,
    },
  ],
  cases: [
    {
      id: 'nm-2025-local-waterAndSanitation',
      office: WATER_AND_SANITATION_DIRECTORS,
      contest: CONTEST,
      expect: EXPECT,
      quote: `${FILING_DAY} … ${WRITE_IN_DAY} … ${WITHDRAWAL_DAY}`,
    },
    {
      id: 'nm-2025-local-sscafca',
      office: SSCAFCA_DIRECTORS,
      contest: CONTEST,
      expect: EXPECT,
      quote: `${FILING_DAY} … ${WRITE_IN_DAY} … ${WITHDRAWAL_DAY}`,
    },
  ],
};
