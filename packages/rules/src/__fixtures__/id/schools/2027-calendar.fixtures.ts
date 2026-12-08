// The Secretary of State's 2027 Election Calendar: the 2 November school trustee election, with the
// nonpartisan filing window and the write-in day under 34-1404 and 34-1407.
import type { RulesFixture } from '../../../types.ts';
import { COLLEGE_TRUSTEE, TRUSTEE } from './offices.ts';

const ELECTION = { date: '2027-11-02', kind: 'general', party: null } as const;
const ELECTION_DAY =
  'NOV. 2 Election Day: Polling places — and the county clerk’s office — to be open 8 a.m.–8 p.m.';

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title: 'Idaho Secretary of State, 2027 Election Calendar (revised 12/03/2026)',
    url: 'https://archive.voteidaho.gov/download/2027-election-calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '47c2abe19386604d0436ed01d45296e35e9f52957f05bbbf48245cca72298a72',
  },
  contests: [
    {
      id: 'id-2027-school-trustees',
      office: TRUSTEE,
      year: 2027,
      expect: [ELECTION],
      quote: ELECTION_DAY,
    },
    {
      // Community college trustees are elected in even years only (33-2106(2)).
      id: 'id-2027-college-trustees',
      office: COLLEGE_TRUSTEE,
      year: 2027,
      expect: [],
      quote: ELECTION_DAY,
    },
  ],
  cases: [
    {
      id: 'id-2027-school-trustee-petition',
      office: TRUSTEE,
      contest: ELECTION,
      expect: [
        { track: 'nonpartisan', opensOn: '2027-08-16', closesOn: '2027-08-27', closesTime: '17:00' },
      ],
      quote:
        'AUG. 16 – 27 City and Nonpartisan Candidate Filing Window: Candidates may file nomination petitions with the county clerk beginning at 8 a.m. on Monday and must be filed by 5:00 p.m. on the last day of the filing period.',
    },
    {
      id: 'id-2027-school-trustee-write-in',
      office: TRUSTEE,
      contest: ELECTION,
      expect: [{ track: 'write_in', closesOn: '2027-09-03' }],
      quote:
        'SEP. 3 City and Political Subdivision Nonpartisan Write-In Candidates: Deadline for write-in candidates for office to file a declaration of intent with the county clerk for the Nov. 2 election.',
    },
  ],
};
