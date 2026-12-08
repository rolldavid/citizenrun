// The November 3, 2026 election under chapter 113 of 2025: nominating petitions from the twelfth
// Monday to the tenth Friday before it, write-in declarations and withdrawal by the ninth Friday. A
// countywide highway district elects its commissioners at this general election (40-1404).
import type { RulesFixture } from '../../../types.ts';
import { COUNTYWIDE_HIGHWAY_COMMISSIONER } from './offices.ts';

const FILING =
  'AUG. 17 – 28 Magistrate Judges and Nonpartisan Candidate Filing Window: Candidates may file nomination petitions with the clerk of the political subdivison beginning at 8 a.m on Monday and must be filed by 5:00pm on the last day of the filing period. [§34-1404, Idaho Code]';
const WRITE_IN =
  'SEP. 4 Write-In Candidates Deadline: Deadline for nonpartisan write-in candidates for office to file a declaration of intent with the clerk of the political subdivision for the Nov. 3 election. [§34-1407, Idaho Code]';
const WITHDRAWAL =
  'SEP. 4 Candidate Withdrawal Deadline: Last day partisan and nonpartisan candidates can withdraw from the Nov. 3 election. [§34-1405A, Idaho Code]';
const ELECTION_DAY =
  'NOV. 3 Election Day: Polling places — and the county clerk’s office — to be open 8 a.m.–8 p.m.';

const NOVEMBER_2026 = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title: 'Idaho Secretary of State: 2026 Election Calendar (revised 08/06/2026)',
    url: 'https://archive.voteidaho.gov/download/2026-election-calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'b99375459dc098005553bae8200d7b72d43d0213fab153ba17360c755f556cc8',
  },
  contests: [
    {
      id: 'id-2026-contests-countywideHighwayCommissioner',
      office: COUNTYWIDE_HIGHWAY_COMMISSIONER,
      year: 2026,
      expect: [NOVEMBER_2026],
      quote: ELECTION_DAY,
    },
  ],
  cases: [
    {
      id: 'id-2026-general-countywideHighwayCommissioner',
      office: COUNTYWIDE_HIGHWAY_COMMISSIONER,
      contest: NOVEMBER_2026,
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-08-17',
          closesOn: '2026-08-28',
          closesTime: '17:00',
          withdrawalDeadline: '2026-09-04',
        },
        { track: 'write_in', closesOn: '2026-09-04' },
      ],
      quote: `${FILING} … ${WRITE_IN} … ${WITHDRAWAL}`,
    },
  ],
};
