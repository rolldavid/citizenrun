// The November 2, 2021 general city election from the Secretary of State's 2021 Idaho Election
// Calendar (a Wayback Machine copy of its own file, D-955): city candidate filing opens at 8 a.m.
// on the eleventh Monday and closes at 5 p.m. on the ninth Friday before the election (Idaho Code
// 50-410(1) as amended in 2014).
import type { RulesFixture } from '../../../types.ts';
import { councilCase, generalContest } from './offices.ts';

const GENERAL = { date: '2021-11-02', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title:
      'Idaho Secretary of State, 2021 Idaho Election Calendar (web.archive.org capture 20251021023141)',
    url: 'https://sos.idaho.gov/elections/publications/2021ElectionCalendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'c95d7f1e4691feebf13d198bd00a9545b09c6056b801929ea8f0fe374c87157c',
  },
  contests: [
    generalContest(
      'id-2021-muni-general-city-council',
      GENERAL.date,
      'Nov. 2 Election Day: Polling places — and the county clerk’s office — to be open 8 a.m.–8 p.m.',
    ),
  ],
  cases: [
    councilCase(
      'id-2021-muni-declaration-city-council',
      GENERAL,
      [{ track: 'nonpartisan', opensOn: '2021-08-23', closesOn: '2021-09-03', closesTime: '17:00' }],
      'Aug. 23 City Candidate Filing Opens: Candidates for city elective offices may file nomination petitions with the city clerk beginning at 8 a.m. [§50-410, Idaho Code] Sep. 3 Nonpartisan Candidate Filing Deadline: Petitions must be filed by 5 p.m. — with the clerk of the political subdivision — to nominate political subdivision candidates — for the Nov. 2 election. [§34-1404 and §50-410, Idaho Code]',
    ),
  ],
};
