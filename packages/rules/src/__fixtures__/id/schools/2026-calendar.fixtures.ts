// The Secretary of State's 2026 Election Calendar: the 19 May primary and the 3 November general,
// at which the Superintendent of Public Instruction and the community college trustees were
// elected, with the state-office declaration and write-in days and the nonpartisan filing window.
import type { RulesFixture } from '../../../types.ts';
import { COLLEGE_TRUSTEE, SUPERINTENDENT, TRUSTEE } from './offices.ts';

const PRIMARY_DAY =
  'MAY 19 Election Day: Polling places — and the county clerk’s office — to be open 8 a.m.–8 p.m.';
const GENERAL_DAY =
  'NOV. 3 Election Day: Polling places — and the county clerk’s office — to be open 8 a.m.–8 p.m.';
const STATE_FILING =
  'FEB. 23 – 27 Candidate Filing Period for Federal, State, Legislative, and Judicial Offices: Candidates may file declarations of candidacy with the Secretary of State beginning at 8 a.m. on Monday and must be filed by no later than 5:00 p.m. on the last day of the filing period.';
const STATE_WRITE_IN =
  'MAR. 6 Write-In Candidate Filing Deadline for Federal, State, and Legislative Offices: Deadline for write-in candidates to file a declaration of intent with the Secretary of State.';
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title: 'Idaho Secretary of State, 2026 Election Calendar (revised 08/06/2026)',
    url: 'https://archive.voteidaho.gov/download/2026-election-calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'b99375459dc098005553bae8200d7b72d43d0213fab153ba17360c755f556cc8',
  },
  contests: [
    {
      id: 'id-2026-superintendent',
      office: SUPERINTENDENT,
      year: 2026,
      expect: [
        { date: '2026-05-19', kind: 'primary', party: 'democratic' },
        { date: '2026-05-19', kind: 'primary', party: 'republican' },
        GENERAL,
      ],
      quote: `${PRIMARY_DAY} … ${GENERAL_DAY}`,
    },
    {
      id: 'id-2026-college-trustees',
      office: COLLEGE_TRUSTEE,
      year: 2026,
      expect: [GENERAL],
      quote: GENERAL_DAY,
    },
    {
      // School district trustees are elected in odd years only (33-503(1)).
      id: 'id-2026-school-trustees',
      office: TRUSTEE,
      year: 2026,
      expect: [],
      quote: GENERAL_DAY,
    },
  ],
  cases: [
    {
      id: 'id-2026-superintendent-declaration',
      office: SUPERINTENDENT,
      contest: { date: '2026-05-19', kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', opensOn: '2026-02-23', closesOn: '2026-02-27', closesTime: '17:00' },
        { track: 'write_in', closesOn: '2026-03-06' },
      ],
      quote: `${STATE_FILING} … ${STATE_WRITE_IN}`,
    },
    {
      id: 'id-2026-superintendent-independent',
      office: SUPERINTENDENT,
      contest: GENERAL,
      expect: [
        { track: 'independent', opensOn: '2026-02-23', closesOn: '2026-02-27', closesTime: '17:00' },
        { track: 'write_in', closesOn: '2026-03-06' },
      ],
      quote: `${STATE_FILING} … ${STATE_WRITE_IN}`,
    },
    {
      id: 'id-2026-college-trustee-petition',
      office: COLLEGE_TRUSTEE,
      contest: GENERAL,
      expect: [
        { track: 'nonpartisan', opensOn: '2026-08-17', closesOn: '2026-08-28', closesTime: '17:00' },
      ],
      quote:
        'AUG. 17 – 28 Magistrate Judges and Nonpartisan Candidate Filing Window: Candidates may file nomination petitions with the clerk of the political subdivison beginning at 8 a.m on Monday and must be filed by 5:00pm on the last day of the filing period.',
    },
    {
      id: 'id-2026-college-trustee-write-in',
      office: COLLEGE_TRUSTEE,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2026-09-04' }],
      quote:
        'SEP. 4 Write-In Candidates Deadline: Deadline for nonpartisan write-in candidates for office to file a declaration of intent with the clerk of the political subdivision for the Nov. 3 election.',
    },
  ],
};
