// The November 2, 2027 general city election from the Secretary of State's 2027 Election Calendar
// (revised 12/03/2026), published on its own host: filing from the twelfth Monday to 5 p.m. on the
// tenth Friday before the election (34-1404, which 50-410(1) adopts), and the write-in declaration
// and the withdrawal by the ninth Friday (34-1407(1), 34-1405A). Published dates, never computed
// (D-380).
import type { RulesFixture } from '../../../types.ts';
import { councilCase, generalContest } from './offices.ts';

const GENERAL = { date: '2027-11-02', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title: 'Idaho Secretary of State, 2027 Election Calendar (revised 12/03/2026)',
    url: 'https://archive.voteidaho.gov/download/2027-election-calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '47c2abe19386604d0436ed01d45296e35e9f52957f05bbbf48245cca72298a72',
  },
  contests: [
    generalContest(
      'id-2027-muni-general-city-council',
      GENERAL.date,
      'NOV. 2 Election Day: Polling places — and the county clerk’s office — to be open 8 a.m.–8 p.m.',
    ),
  ],
  cases: [
    councilCase(
      'id-2027-muni-declaration-city-council',
      GENERAL,
      [
        {
          track: 'nonpartisan',
          opensOn: '2027-08-16',
          closesOn: '2027-08-27',
          closesTime: '17:00',
          withdrawalDeadline: '2027-09-03',
        },
      ],
      'AUG. 16 – 27 City and Nonpartisan Candidate Filing Window: Candidates may file nomination petitions with the county clerk beginning at 8 a.m. on Monday and must be filed by 5:00 p.m. on the last day of the filing period. [§34-1404 and §50-410, Idaho Code] SEP. 3 Nonpartisan Candidate Withdrawal Deadline: Last day nonpartisan candidates can withdraw from the Nov. 2 election. [§34-1405A, Idaho Code]',
    ),
    councilCase(
      'id-2027-muni-write-in-city-council',
      GENERAL,
      [{ track: 'write_in', closesOn: '2027-09-03' }],
      'SEP. 3 City and Political Subdivision Nonpartisan Write-In Candidates: Deadline for write-in candidates for office to file a declaration of intent with the county clerk for the Nov. 2 election. [§34-1407, Idaho Code]',
    ),
  ],
};
