// The November 4, 2025 general city election from the Secretary of State's 2025 Idaho Election
// Calendar (a Wayback Machine copy of its own file, D-955), under 2025 Idaho Sess. Laws ch. 113:
// filing from the twelfth Monday to 5 p.m. on the tenth Friday before the election (34-1404, which
// 50-410(1) adopts), and the write-in declaration and the withdrawal by the ninth Friday (34-1407(1),
// 34-1405A).
import type { RulesFixture } from '../../../types.ts';
import { councilCase, generalContest } from './offices.ts';

const GENERAL = { date: '2025-11-04', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title:
      'Idaho Secretary of State, 2025 Idaho Election Calendar (web.archive.org capture 20260407014752)',
    url: 'https://sos.idaho.gov/elections/publications/2025ElectionCalendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'eaf8a7b75a97ab3407ef093a4f8dd22bb1dcb58b5e54e9c53b6a03e565204d28',
  },
  contests: [
    generalContest(
      'id-2025-muni-general-city-council',
      GENERAL.date,
      'Nov. 4 Election Day : Polling places — and the county clerk’s office — to be open 8 a.m.–8 p.m.',
    ),
  ],
  cases: [
    councilCase(
      'id-2025-muni-declaration-city-council',
      GENERAL,
      [
        {
          track: 'nonpartisan',
          opensOn: '2025-08-18',
          closesOn: '2025-08-29',
          closesTime: '17:00',
          withdrawalDeadline: '2025-09-05',
        },
      ],
      'Aug. 18 – 29 City and Nonpartisan Candidate Filing Window : Candidates may file nomination petitions with the clerk of the political subdivison beginning at 8 a.m on Monday and must be filed by 5:00pm on the last day of the filing period. [§34-1404 and §50-410, Idaho Code] Sep. 5 Nonpartisan Candidate Withdrawal Deadline: Last day nonpartisan candidates can withdraw from the Nov. 4 election. [§34-1405A, Idaho Code]',
    ),
    councilCase(
      'id-2025-muni-write-in-city-council',
      GENERAL,
      [{ track: 'write_in', closesOn: '2025-09-05' }],
      'Sep. 5 City and Political Subdivision Nonpartisan Write-In Candidates : Deadline for write-in candidates for office to file a declaration of intent with the clerk of the political subdivision for the Nov. 4 election. [§34-1407, Idaho Code]',
    ),
  ],
};
