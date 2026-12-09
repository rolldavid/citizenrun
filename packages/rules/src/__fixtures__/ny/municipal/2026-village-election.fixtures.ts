// The Westchester County Board of Elections' calendar for the village elections of Wednesday,
// March 18, 2026 (March 17 was the third Tuesday, so the villages voted on the 18th; the petition
// dates are computed from the 17th): the election and the independent nominating petition dates.
import type { RulesFixture } from '../../../types.ts';
import { villageFixtureParts } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: 'Westchester County Board of Elections: Village Election Calendar, Wednesday, March 18, 2026',
    url: 'https://citizenparticipation.westchestergov.com/images/stories/pdfs/2026/2026-village-election-calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'a2807950279779da9fd3d8934c3d0a555dce27e81165c39f3b6de764ce677faf',
  },
  ...villageFixtureParts(
    2026,
    {
      election: '2026-03-18',
      signing: '2025-12-30',
      opens: '2026-02-03',
      closes: '2026-02-10',
    },
    {
      election: 'Village Election Calendar – Wednesday, March 18, 2026',
      petitions:
        '12/30/25 FIRST day to sign an independent nominating petition. 2/3-2/10/26 DATES to file independent nominating petition, Sec. 6-210.3.',
    },
  ),
};
