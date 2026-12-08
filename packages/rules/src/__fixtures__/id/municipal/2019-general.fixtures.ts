// The November 5, 2019 general city election from the Secretary of State's 2019 Election
// Consolidation Calendar (a Wayback Machine copy of its own file, D-955): the declaration of
// candidacy from the eleventh Monday to 5 p.m. on the ninth Friday before election day (Idaho Code
// 50-410(1) as amended in 2014).
import type { RulesFixture } from '../../../types.ts';
import { councilCase, generalContest } from './offices.ts';

const GENERAL = { date: '2019-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title:
      'Idaho Secretary of State, 2019 Election Consolidation Calendar (web.archive.org capture 20240512114809)',
    url: 'https://sos.idaho.gov/elect/Calendar/2019.pdf',
    retrievedOn: '2026-12-07',
    sha256: '7084b1f8e33e936d35be1c295264431d87e8dd152cf1054d74aa0851daae287f',
  },
  contests: [
    generalContest(
      'id-2019-muni-general-city-council',
      GENERAL.date,
      'November 5 Election 8:00 a.m. to 8:00 p.m.',
    ),
  ],
  cases: [
    councilCase(
      'id-2019-muni-declaration-city-council',
      GENERAL,
      [{ track: 'nonpartisan', opensOn: '2019-08-26', closesOn: '2019-09-06', closesTime: '17:00' }],
      'August 26 First day for filing declarations of candidacy for the Municipal Election to be held November 5. Filing is with the City Clerk. (50-410, Idaho Code) September 6 Last day to file until 5:00 p.m. as a candidate for the City Election to be held on November 5. Filing is with the City Clerk (Se. 50-410)',
    ),
  ],
};
