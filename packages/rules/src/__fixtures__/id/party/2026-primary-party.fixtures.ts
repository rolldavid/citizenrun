// The precinct committee seats at the May 19, 2026 primary, from the Secretary of State's 2026
// election calendar (revised 08/06/2026).
import type { RulesFixture } from '../../../types.ts';
import { PRECINCT_COMMITTEEMAN } from './offices.ts';

const FILING =
  'MAR. 2 – 13 Candidate Filing Period for County Offices, Precinct Committeemen, and Nonpartisan Candidates: Candidates may file declarations of candidacy with the county clerk or the clerk of the political subdivision beginning at 8 a.m. on Monday and must be filed by no later than 5:00 p.m. on the last day of the filing period. [§34-704, Idaho Code]';
const WITHDRAWAL =
  'MAR. 20 Withdrawal Deadline for County Offices, Precinct Committeemen, and Nonpartisan Offices: Last day to withdraw with the county clerk or the clerk of the political subdivision for the primary election. [§34-717, §34-1405A, Idaho Code]';
const ELECTION_DAY =
  'MAY 19 Election Day: Polling places — and the county clerk’s office — to be open 8 a.m.–8 p.m.';
const CERTIFICATES =
  'JUNE 5 Election Certificates to Precinct Committeemen: The county clerk shall issue certificates of election to the precinct committeemen of each political party who receive the highest number of votes, if they received a minimum of 5 votes. [§34-1208, Idaho Code]';
const PARTIES = [
  { date: '2026-05-19', kind: 'primary', party: 'constitution' },
  { date: '2026-05-19', kind: 'primary', party: 'democratic' },
  { date: '2026-05-19', kind: 'primary', party: 'libertarian' },
  { date: '2026-05-19', kind: 'primary', party: 'republican' },
] as const;

const EXPECT = [
  {
    track: 'party_primary',
    opensOn: '2026-03-02',
    closesOn: '2026-03-13',
    closesTime: '17:00',
    withdrawalDeadline: '2026-03-20',
  },
] as const;

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title: '2026 Election Calendar, Idaho Secretary of State (revised 08/06/2026)',
    url: 'https://archive.voteidaho.gov/download/2026-election-calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'b99375459dc098005553bae8200d7b72d43d0213fab153ba17360c755f556cc8',
  },
  contests: [
    {
      id: 'id-2026-precinct-committeeman-contests',
      office: PRECINCT_COMMITTEEMAN,
      year: 2026,
      expect: PARTIES,
      quote: `${ELECTION_DAY} … ${CERTIFICATES}`,
    },
  ],
  cases: [
    {
      id: 'id-2026-primary-precinctCommitteeman-republican',
      office: PRECINCT_COMMITTEEMAN,
      contest: { date: '2026-05-19', kind: 'primary', party: 'republican' },
      expect: EXPECT,
      quote: `${FILING} … ${WITHDRAWAL} … ${ELECTION_DAY}`,
    },
    {
      id: 'id-2026-primary-precinctCommitteeman-democratic',
      office: PRECINCT_COMMITTEEMAN,
      contest: { date: '2026-05-19', kind: 'primary', party: 'democratic' },
      expect: EXPECT,
      quote: `${FILING} … ${WITHDRAWAL} … ${ELECTION_DAY}`,
    },
  ],
};
