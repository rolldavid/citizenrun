// The November 7, 2023 general city election from the Secretary of State's 2023 Idaho Election
// Calendar (a Wayback Machine copy of its own file, D-955): city candidate filing opens at 8 a.m.
// on the eleventh Monday and closes at 5 p.m. on the ninth Friday before the election (Idaho Code
// 50-410(1) as amended in 2014).
import type { RulesFixture } from '../../../types.ts';
import { councilCase, generalContest } from './offices.ts';

const GENERAL = { date: '2023-11-07', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title:
      'Idaho Secretary of State, 2023 Idaho Election Calendar (web.archive.org capture 20230323083259)',
    url: 'https://sos.idaho.gov/elections/publications/2023ElectionCalendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'f67a7a0ce8b0124e3a9ef94eb073cbeec170a34f924c20cb6c4d9b2970ee40b0',
  },
  contests: [
    generalContest(
      'id-2023-muni-general-city-council',
      GENERAL.date,
      'Nov. 7 Election Day: Polling places — and the county clerk’s office — to be open 8 a.m.–8 p.m.',
    ),
  ],
  cases: [
    councilCase(
      'id-2023-muni-declaration-city-council',
      GENERAL,
      [{ track: 'nonpartisan', opensOn: '2023-08-28', closesOn: '2023-09-08', closesTime: '17:00' }],
      'Aug. 28 City Candidate Filing Opens: Candidates for city elective offices may file nomination petitions with the city clerk beginning at 8 a.m. [§50-410, Idaho Code] Sep. 8 Nonpartisan Candidate Filing Deadline: Petitions must be filed by 5 p.m. — with the clerk of the political subdivision — to nominate political subdivision candidates — for the Nov. 7 election. [§34-1404 and §50-410, Idaho Code]',
    ),
  ],
};
